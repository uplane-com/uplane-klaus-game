import { createHash } from 'node:crypto';
import type { ServiceStatus, SystemStatus } from '@office/events';
import { z } from 'zod';
import { sql } from './db';
import { ingest } from './ingest';

const POLL_MS = 30_000;

export interface PageReading {
  status: SystemStatus;
  services: ServiceStatus[];
  message?: string;
}

/** Better Stack states → office states. Planned maintenance is no incident, so it raises no alarm. */
const STATE: Record<string, SystemStatus> = {
  operational: 'operational',
  maintenance: 'operational',
  not_monitored: 'operational',
  degraded: 'degraded',
  downtime: 'outage',
};
const RANK: Record<SystemStatus, number> = { operational: 0, degraded: 1, outage: 2 };

const Page = z.object({
  data: z.object({ attributes: z.object({ aggregate_state: z.string() }) }),
  included: z.array(z.unknown()).default([]),
});
const Resource = z.object({
  type: z.literal('status_page_resource'),
  attributes: z.object({ public_name: z.string().min(1), status: z.string() }),
});
const Report = z.object({
  type: z.literal('status_report'),
  attributes: z.object({ title: z.string().min(1), report_type: z.string().nullish(), ends_at: z.string().nullish() }),
});

/** Items of one kind from the page's `included` list; anything else is skipped. */
const pick = <T extends z.ZodType>(items: unknown[], schema: T): z.infer<T>[] =>
  items.flatMap((item) => {
    const r = schema.safeParse(item);
    return r.success ? [r.data] : [];
  });

/** Reads a Better Stack status page (`<page>/index.json`): the worst state wins. */
export function readBetterStack(json: unknown, now = Date.now()): PageReading {
  const page = Page.parse(json);
  const services: ServiceStatus[] = pick(page.included, Resource).map(({ attributes: a }) => ({
    name: a.public_name.slice(0, 120),
    status: STATE[a.status] ?? 'operational',
  }));
  const status = services.reduce<SystemStatus>(
    (worst, s) => (RANK[s.status] > RANK[worst] ? s.status : worst),
    STATE[page.data.attributes.aggregate_state] ?? 'operational',
  );
  if (status === 'operational') return { status, services: services.slice(0, 100) };

  // An incident someone wrote up on the status page says it best; otherwise name what is affected.
  const incident = pick(page.included, Report)
    .map((r) => r.attributes)
    .find((r) => r.report_type !== 'maintenance' && !(r.ends_at && Date.parse(r.ends_at) <= now));
  const names = (s: SystemStatus) => services.filter((x) => x.status === s).map((x) => x.name).join(', ');
  const summary = [names('outage') && `${names('outage')} down`, names('degraded') && `${names('degraded')} degraded`]
    .filter(Boolean)
    .join(' · ');
  const message = incident?.title ?? (summary || (status === 'outage' ? 'Some services are down' : 'Some services are degraded'));
  return { status, services: services.slice(0, 100), message: message.slice(0, 500) };
}

/**
 * Mirrors the status page into the office: every change becomes a `system.status`
 * event, which turns the red alert on or off on every TV. While the status page
 * cannot be read, the last known state stays.
 */
export function startStatusPage(pageUrl: string) {
  const url = new URL('index.json', pageUrl.endsWith('/') ? pageUrl : `${pageUrl}/`);
  let failing = false;
  const run = async () => {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    const next = readBetterStack(await res.json());
    const [current] = await sql<{ status: SystemStatus; services: ServiceStatus[]; message: string | null; updated_at: Date }[]>`
      select status, services, message, updated_at from system_status where id = 1`;
    if (current && same(current, next)) return;
    const { accepted } = await ingest([{ id: eventId(current?.updated_at ?? null, next), type: 'system.status', ts: Date.now(), ...next }]);
    if (accepted) console.log(`status page: ${next.status}${next.message ? ` (${next.message})` : ''}`);
  };
  const tick = () =>
    run()
      .then(() => {
        if (failing) console.log('status page: readable again');
        failing = false;
      })
      .catch((err) => {
        if (!failing) console.error('status page check failed, keeping the last state:', err);
        failing = true;
      });
  void tick();
  setInterval(tick, POLL_MS).unref();
}

function same(a: { status: SystemStatus; services: ServiceStatus[]; message: string | null }, b: PageReading) {
  return (
    a.status === b.status &&
    (a.message ?? undefined) === b.message &&
    a.services.length === b.services.length &&
    a.services.every((s, i) => s.name === b.services[i].name && s.status === b.services[i].status)
  );
}

/**
 * The same change on top of the same previous state gets the same id, so when
 * several API machines notice a change at once it is still recorded only once.
 */
function eventId(previous: Date | null, next: PageReading) {
  const h = createHash('sha256').update(JSON.stringify([previous?.getTime() ?? null, next])).digest('hex');
  // RFC 9562 version 8 (custom) UUID.
  return [h.slice(0, 8), h.slice(8, 12), `8${h.slice(13, 16)}`, `${'89ab'[parseInt(h[16], 16) & 3]}${h.slice(17, 20)}`, h.slice(20, 32)].join('-');
}
