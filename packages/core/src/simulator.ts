const schedule = [
  ['PLACED', 0], ['ACCEPTED', 15], ['PREPARING', 60],
  ['OUT_FOR_DELIVERY', 120], ['DELIVERED', 210]
] as const;

export type Status = typeof schedule[number][0] | 'CANCELLED';
export type Event = { status: Status; at: Date };

export function simulationSpeed(value = process.env.SIM_SPEED ?? '1') {
  const speed = Number(value);
  if (!Number.isFinite(speed) || speed <= 0) throw new Error('SIM_SPEED must be a positive finite number');
  return speed;
}

export function eventsAt(placedAt: number, cancelledAt: number | null, now: number, speed: number) {
  const events: Event[] = [];
  for (const [status, seconds] of schedule) {
    const at = placedAt + Math.ceil(seconds * 1000 / speed);
    if (at > now || (cancelledAt !== null && at > cancelledAt)) break;
    events.push({ status, at: new Date(at) });
  }
  if (cancelledAt !== null && cancelledAt <= now) {
    events.push({ status: 'CANCELLED', at: new Date(cancelledAt) });
  }
  return events;
}

export function statusAt(placedAt: number, cancelledAt: number | null, now: number, speed: number) {
  return eventsAt(placedAt, cancelledAt, now, speed).at(-1)?.status ?? 'PLACED';
}
