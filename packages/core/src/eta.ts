type Point = { lat: number; lng: number };
const radians = (degrees: number) => degrees * Math.PI / 180;

export function travelMinutes(from: Point, to: Point) {
  const a = Math.sin(radians(from.lat - to.lat) / 2) ** 2 +
    Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) *
    Math.sin(radians(from.lng - to.lng) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, a)));
  return Math.ceil(km * 1.3 / 25 * 60);
}
