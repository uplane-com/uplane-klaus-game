import * as THREE from 'three';
import './style.css';
import type { AgentEventSource } from '@office/events';
import { ApiEventSource, type ConnectionState } from './api-source';
import { DemoSource } from './demo-source';
import { Navigation } from './nav/navigation';
import { loadFurniture } from './render/assets';
import { AlarmSystem } from './render/alarms';
import { Cinematics } from './render/cinematics';
import { readQuality } from './config/quality';
import { DailyCounter, XMAS, seasonChanged, seasonGreeting } from './config/season';
import { DayCycle } from './render/dayCycle';
import { DebugOverlay } from './ui/debug';
import { Guards } from './render/guards';
import { SeatedStaff } from './render/seatedStaff';
import { Booths } from './render/booths';
import { Housekeeping } from './sim/housekeeping';
import { RobotVisitor } from './sim/robotVisitor';
import { SlidingDoors } from './render/slidingDoors';
import { Turnstiles } from './render/turnstiles';
import { TicketWall } from './render/ticketWall';
import { Smoke } from './render/smoke';
import { Snow } from './render/snow';
import { HELIPAD } from './config/transport';
import { Balloon } from './render/balloon';
import { Character, CharacterLibrary } from './render/characters';
import { VehicleFactory } from './render/vehicles';
import { OfficeView, loadLogo } from './render/office';
import { Stage } from './render/stage';
import { Director } from './sim/director';
import { AgentStore } from './sim/store';
import { TransportSystem } from './sim/transport';
import { Hud } from './ui/hud';
import { buildLayout } from './world/layout';

const urlParams = new URLSearchParams(location.search);

async function main() {
  const app = document.getElementById('app')!;
  const loading = document.createElement('div');
  loading.className = 'loading';
  loading.textContent = 'Building the office…';
  app.appendChild(loading);

  // Uplane fonts are used in canvas textures (logo), so wait briefly for them.
  await Promise.race([document.fonts.load('500 64px "Lab Grotesque"').catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
  await loadLogo('brand/uplane_logo_horizontal.svg');

  const layout = buildLayout();
  const [nav, furniture, chars, vehicles] = await Promise.all([
    Navigation.create(layout),
    loadFurniture(),
    CharacterLibrary.load(),
    VehicleFactory.load(),
  ]);

  // ?quality=low|medium|high (low for weak TV sticks), ?debug for the diagnostics overlay.
  const quality = readQuality(urlParams);
  Character.animEvery = quality.animEvery;
  const stage = new Stage(app, new THREE.Vector3(35, 0, 42), quality);
  // TV GPUs can drop the WebGL context under memory pressure: recover by reloading.
  stage.renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    debug?.error('WebGL context lost, reloading…');
    setTimeout(() => location.reload(), 5000);
  });
  const debug = urlParams.has('debug') ? new DebugOverlay(stage.renderer, quality, () => director.actors.size) : null;
  const office = new OfficeView(layout, furniture);
  stage.scene.add(office.group);
  const booths = new Booths(layout.booths);
  office.group.add(booths.group);
  stage.staticCasters = office.group;

  const alarms = new AlarmSystem(layout.alarms, stage.sun, stage.hemi);
  stage.scene.add(alarms.group);

  const store = new AgentStore();
  const director = new Director(store, layout, nav, chars, stage.scene, office);
  const transport = new TransportSystem(stage.scene, layout, vehicles, {
    alight: (id, pos, mode, slot) => director.alight(id, pos, mode, slot),
    character: (id) => director.characterInTransit(id),
    rideGone: (id) => director.rideGone(id),
    santa: () => chars.createSanta(),
    // TV mode: go and watch Santa land, at most every five minutes.
    santaComing: () => {
      if (simTime - lastSantaShot < 300) return;
      if (cinematics.feature('santa', new THREE.Vector3(HELIPAD.x + 6, 0, HELIPAD.z - 2), 1.7, 22)) lastSantaShot = simTime;
    },
  });
  let lastSantaShot = -Infinity;
  director.attachTransport(transport);

  // Live data from the office API (?api=… / VITE_OFFICE_API, or the same origin when the
  // API serves the page). Without an API the office stays empty.
  const params = new URLSearchParams(location.search);
  const apiKey = params.get('key');
  const apiUrl = params.get('api') ?? import.meta.env.VITE_OFFICE_API ?? (import.meta.env.DEV ? null : location.origin);
  let connection: { state: ConnectionState; detail?: string } = { state: 'connecting' };
  let showConnection: ((state: ConnectionState, detail?: string) => void) | null = null;
  const onConnection = (state: ConnectionState, detail?: string) => {
    connection = { state, detail };
    showConnection?.(state, detail);
  };
  const source: AgentEventSource | null = apiUrl ? new ApiEventSource(apiUrl, apiKey, onConnection) : null;
  await source?.start((e) => store.apply(e));
  // ?demo: simulated Uplane agents on top of the real data (at least 50 in total, browser-only).
  const countReal = () => {
    let n = 0;
    for (const a of store.agents.values()) if (a.status === 'active' && !a.id.startsWith('demo-')) n++;
    return n;
  };
  const countRealTickets = () => {
    let n = 0;
    for (const t of store.tickets.values()) if (!t.id.startsWith('demo-') && (t.stateType === 'unstarted' || t.stateType === 'started')) n++;
    return n;
  };
  const demo = urlParams.has('demo') ? new DemoSource(countReal, countRealTickets) : null;
  demo?.start((e) => store.apply(e));

  // Christmas: the pile of presents under the lobby tree grows with the tasks finished today
  // (?presents=40 previews a pile of that size instead).
  const presetPresents = params.get('presents');
  if (XMAS && office.tree && presetPresents !== null) office.tree.setPresents(Number(presetPresents) || 0);
  const tasksDone = XMAS && office.tree && presetPresents === null ? new DailyCounter(demo ? 'office:tasks-done:demo' : 'office:tasks-done') : null;
  if (tasksDone) {
    office.tree!.setTasksDone(tasksDone.current());
    store.subscribe((e) => {
      if (e.type !== 'agent.task_completed') return;
      tasksDone.add();
      office.tree!.setTasksDone(tasksDone.value);
    });
  }

  // Linear ticket wall: redraw (throttled) when tickets change, and once a minute for the 24h Done window.
  const ticketWall = layout.ticketWall ? new TicketWall(layout.ticketWall) : null;
  if (ticketWall) stage.scene.add(ticketWall.group);
  let ticketsDirty = true;
  let ticketTimer = 0;
  store.subscribe((e) => {
    if (e.type === 'ticket.upserted' || e.type === 'ticket.removed') ticketsDirty = true;
  });
  const guards = new Guards(stage.scene, chars, layout.guards);
  const reception = new SeatedStaff(stage.scene, (i) => chars.createReceptionist(i), layout.receptionists);
  // The server room is never unattended: one operator permanently holds a NOC seat.
  const nocSeat = layout.rooms.get('server')?.seats.find((s) => s.kind === 'desk');
  if (nocSeat) nocSeat.occupant = 'noc-operator';
  const operator = new SeatedStaff(stage.scene, () => chars.createOperator(), nocSeat ? [{ x: nocSeat.pos.x, z: nocSeat.pos.z, yaw: nocSeat.yaw }] : []);
  // Janitor + cleaner when the office is quiet.
  const housekeeping = new Housekeeping(stage.scene, chars, nav, layout, () => director.actors.size);
  // Occasionally a humanoid robot tours the office when it's quiet.
  const robot = new RobotVisitor(stage.scene, nav, layout, () => director.actors.size);
  // Automatic glass doors on the server room.
  const serverDoors = new SlidingDoors([...layout.rooms.values()].filter((r) => r.def.kind === 'server').flatMap((r) => r.doors));
  stage.scene.add(serverDoors.group);
  const people = function* () {
    for (const a of director.actors.values()) if (!a.riding) yield a.body;
  };
  const gates = layout.turnstiles ? new Turnstiles(layout.turnstiles) : null;
  if (gates) {
    stage.scene.add(gates.group);
    director.attachGates(gates);
    // Receptionists greet everyone coming in with a wave and a wink.
    director.onEnter = (x, z) => reception.greet(x, z);
  }
  const smoke = new Smoke(layout.racks);
  stage.scene.add(smoke.points);
  // Christmas: light snowfall (fewer flakes on weak TV sticks).
  const snow = XMAS ? new Snow(quality.level === 'low' ? 2500 : quality.level === 'medium' ? 3500 : 4500) : null;
  if (snow) stage.scene.add(snow.points);

  // TV mode: auto camera tour; picks a walking agent for the "follow" shot.
  const cinematics = new Cinematics(stage, () => {
    const walkers = [...director.actors.values()].filter((a) => a.body.phase === 'walking' && !a.riding);
    const a = walkers[Math.floor(Math.random() * walkers.length)];
    if (!a) return null;
    return () => (director.actors.has(a.id) && !a.riding ? new THREE.Vector3(a.body.x, 0, a.body.z) : null);
  }, (x0, z0, x1, z1) => {
    let n = 0;
    for (const a of director.actors.values()) if (!a.riding && a.body.x >= x0 && a.body.x <= x1 && a.body.z >= z0 && a.body.z <= z1) n++;
    return n;
  });

  const hud = new Hud(app, stage, director, store);
  // Hovering a room raises its name sign up to wall height.
  const roomList = [...layout.rooms.values()];
  hud.onGroundHover = (x, z) => {
    const room = x === null || z === null ? null : roomList.find((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);
    office.hoverRoom(room?.def.id ?? null);
  };
  const shadowsBox = document.querySelector<HTMLInputElement>('#shadows');
  if (shadowsBox) shadowsBox.checked = quality.shadows !== 'off';
  // Day/night from the real sun over San Francisco (?time=21:30 previews an SF time).
  const dayCycle = new DayCycle(stage, office, params.get('time'));
  dayCycle.onLevels = (sun, hemi) => {
    alarms.baseSun = sun;
    alarms.baseHemi = hemi;
  };
  dayCycle.apply();
  snow?.setNight(office.night);
  const clockText = () => (XMAS ? `${dayCycle.label} · ${seasonGreeting()}` : dayCycle.label);
  hud.setClock(clockText());
  let dayTimer = 0;
  if (!apiUrl && demo) hud.setConnection('live');
  else if (!apiUrl) hud.setConnection('offline', 'No data source. Open with ?api=<url>&key=<key>.');
  else {
    hud.setConnection(connection.state, connection.detail);
    showConnection = (state, detail) => hud.setConnection(state, detail);
  }
  hud.onTvMode = (on) => {
    cinematics.enabled = on;
    if (on) {
      hud.follow = false;
      cinematics.restart();
    }
  };
  // ?kiosk hides the controls and event feed for wall displays.
  if (new URLSearchParams(location.search).has('kiosk')) document.body.classList.add('kiosk');
  loading.remove();

  // Debug handle for poking at the sim from the console.
  Object.assign(window, { office: { layout, nav, director, store, source, stage, chars, transport, housekeeping, robot, dayCycle, demo, THREE, view: office, get cinematics() { return cinematics; } } });

  const timer = new THREE.Timer();
  let simTime = 0;
  // ?santa: Santa's sleigh comes right away (it also brings some of the guests who would fly in).
  if (XMAS && params.has('santa')) transport.sendSanta();
  const step = (dt: number) => {
    simTime += dt;
    const canvasH = stage.renderer.domElement.clientHeight * Math.min(window.devicePixelRatio, 2);
    const pxPerUnit = (canvasH * stage.camera.zoom) / (stage.camera.top - stage.camera.bottom);
    transport.update(dt, simTime, pxPerUnit);
    nav.update(dt);
    const zoom = stage.camera.zoom;
    Balloon.zoom = zoom;
    director.update(dt, THREE.MathUtils.clamp(18 + zoom * 9, 20, 46) * Math.min(window.devicePixelRatio, 2));
    demo?.update(dt);
    ticketTimer -= dt;
    if (ticketWall && ((ticketsDirty && ticketTimer <= 59.5) || ticketTimer <= 0)) {
      ticketWall.setTickets(store.tickets.values());
      ticketsDirty = false;
      ticketTimer = 60;
    }
    office.update(dt);
    office.updateLights(dt, pxPerUnit);
    snow?.update(dt, pxPerUnit, stage.controls.target);
    booths.update();
    dayTimer -= dt;
    if (dayTimer <= 0) {
      dayTimer = 15;
      dayCycle.apply();
      snow?.setNight(office.night);
      hud.setClock(clockText());
      stage.refreshShadows();
      if (tasksDone) office.tree!.setTasksDone(tasksDone.current());
      // Decorations go up on December 1 and come down after January 6, also on TVs that never reload.
      if (seasonChanged()) location.reload();
    }
    const incident = store.system.status !== 'operational';
    alarms.update(dt, incident, simTime);
    guards.update(dt, simTime, incident);
    reception.update(dt, simTime, incident);
    operator.update(dt, simTime, incident);
    housekeeping.update(dt, simTime);
    robot.update(dt, simTime);
    gates?.update(dt);
    serverDoors.update(dt, people());
    if (!hud.follow) cinematics.update(dt, incident);
    smoke.update(dt, incident, pxPerUnit);
    hud.update(dt);
  };
  // Frame cap (low quality: 30 fps) so weak players aren't pegged at 100%.
  const minFrameMs = 1000 / quality.maxFps - 1;
  let lastFrame = 0;
  const loop = (now = performance.now()) => {
    requestAnimationFrame(loop);
    if (now - lastFrame < minFrameMs) return;
    lastFrame = now;
    timer.update(now);
    step(Math.min(timer.getDelta(), 1 / 20));
    stage.render();
    debug?.frame();
  };
  loop();
  // Debug: fast-forward the visualisation from the console, e.g. office.fastForward(10).
  Object.assign((window as unknown as { office: object }).office, {
    fastForward: (seconds: number) => {
      for (let t = 0; t < seconds; t += 1 / 30) step(1 / 30);
      stage.render();
    },
  });
}

main().catch((err) => {
  console.error(err);
  const pre = document.createElement('pre');
  pre.style.cssText = 'padding:20px;color:#b00;white-space:pre-wrap';
  pre.textContent = String(err?.stack ?? err);
  document.getElementById('app')!.replaceChildren(pre);
  // Unattended screens retry on their own.
  if (urlParams.has('kiosk')) setTimeout(() => location.reload(), 30_000);
});
