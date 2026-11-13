// Classifies a map pin from OpenStreetMap ways and amenities.
// Distance is the shortest distance from the pin to a way, in metres.
// A carriageway is accepted at 25 metres or less. A nearer low class wins
// when another carriageway is within 8 metres of that closest distance.

const SNAP_METRES = 25;
const AMBIGUITY_METRES = 8;
const NO_ROAD_SCORE = 0.25;
const HOSPITAL_BASE = 0.7;
const HOSPITAL_RADIUS_M = 300;
const SCHOOL_BASE = 0.5;
const SCHOOL_RADIUS_M = 250;
const METRES_PER_DEGREE_LAT = 110540;

const ROAD_SCORES = {
  motorway: 1,
  motorway_link: 1,
  trunk: 1,
  trunk_link: 1,
  primary: 0.75,
  primary_link: 0.75,
  secondary: 0.55,
  secondary_link: 0.55,
  tertiary: 0.4,
  tertiary_link: 0.4,
  unclassified: 0.2,
  unclassified_link: 0.2,
  residential: 0.2,
  residential_link: 0.2,
  living_street: 0.2,
  living_street_link: 0.2,
  service: 0.2,
  service_link: 0.2,
};

const SCHOOL_AMENITIES = new Set(['school', 'college', 'university', 'kindergarten']);

function className(score) {
  if (score >= 1) return 'highway';
  if (score >= 0.75) return 'arterial';
  if (score >= 0.55) return 'main';
  if (score >= 0.4) return 'collector';
  return 'residential';
}

function localMetres(pinLat, pinLon, lat, lon) {
  const xScale = 111320 * Math.cos(pinLat * Math.PI / 180);
  const x = (lon - pinLon) * xScale;
  const y = (lat - pinLat) * METRES_PER_DEGREE_LAT;
  return { x, y };
}

function distanceToPoint(pinLat, pinLon, lat, lon) {
  const { x, y } = localMetres(pinLat, pinLon, lat, lon);
  return Math.sqrt(x * x + y * y);
}

function distanceToSegment(pinLat, pinLon, start, end) {
  const a = localMetres(pinLat, pinLon, start.lat, start.lon);
  const b = localMetres(pinLat, pinLon, end.lat, end.lon);
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lengthSquared = abx * abx + aby * aby;
  let t = 0;
  if (lengthSquared > 0) {
    t = ((0 - a.x) * abx + (0 - a.y) * aby) / lengthSquared;
    t = Math.max(0, Math.min(1, t));
  }
  const x = a.x + t * abx;
  const y = a.y + t * aby;
  return Math.sqrt(x * x + y * y);
}

function distanceToWay(pinLat, pinLon, points) {
  if (!points || points.length === 0) {
    return Infinity;
  }
  if (points.length === 1) {
    return distanceToPoint(pinLat, pinLon, points[0].lat, points[0].lon);
  }
  let nearest = Infinity;
  for (let index = 1; index < points.length; index += 1) {
    nearest = Math.min(nearest, distanceToSegment(pinLat, pinLon, points[index - 1], points[index]));
  }
  return nearest;
}

function decay(distanceM, base, radiusM) {
  if (distanceM === null || distanceM === undefined || distanceM > radiusM) {
    return 0;
  }
  return base * Math.max(0, 1 - distanceM / radiusM);
}

function nearestFacility(pinLat, pinLon, facilities, accepted, radiusM) {
  let nearest = null;
  for (const facility of facilities || []) {
    if (!accepted.has(facility.amenity)) {
      continue;
    }
    const distanceM = distanceToWay(pinLat, pinLon, facility.points);
    if (distanceM > radiusM) {
      continue;
    }
    if (nearest === null || distanceM < nearest) {
      nearest = distanceM;
    }
  }
  return nearest;
}

function classifyLocation(lat, lon, input) {
  const source = input || {};
  const measured = [];
  for (const way of source.ways || []) {
    const score = ROAD_SCORES[way.highway];
    if (score === undefined) {
      continue;
    }
    const distanceM = distanceToWay(lat, lon, way.points);
    if (distanceM <= SNAP_METRES) {
      measured.push({ id: way.id, highway: way.highway, score, distanceM });
    }
  }

  let roadScore = NO_ROAD_SCORE;
  let roadClass = null;
  let roadOsmId = null;
  let roadDistanceM = null;
  let roadMatch = 'none';

  if (measured.length > 0) {
    measured.sort((a, b) => a.distanceM - b.distanceM || a.id - b.id);
    const closest = measured[0].distanceM;
    const group = measured.filter((way) => way.distanceM <= closest + AMBIGUITY_METRES);
    group.sort((a, b) => a.score - b.score || a.distanceM - b.distanceM || a.id - b.id);
    const chosen = group[0];
    roadScore = chosen.score;
    roadClass = className(chosen.score);
    roadOsmId = chosen.id;
    roadDistanceM = Math.round(chosen.distanceM);
    roadMatch = group.length > 1 ? 'ambiguous' : 'snapped';
  }

  const hospitalDistance = nearestFacility(
    lat, lon, source.facilities, new Set(['hospital']), HOSPITAL_RADIUS_M
  );
  const schoolDistance = nearestFacility(
    lat, lon, source.facilities, SCHOOL_AMENITIES, SCHOOL_RADIUS_M
  );
  const hospitalImportance = decay(hospitalDistance, HOSPITAL_BASE, HOSPITAL_RADIUS_M);
  const schoolImportance = decay(schoolDistance, SCHOOL_BASE, SCHOOL_RADIUS_M);
  const facilityScore = 1 - (1 - hospitalImportance) * (1 - schoolImportance);
  const locationScore = roadScore + (1 - roadScore) * facilityScore;

  return {
    roadClass,
    roadOsmId,
    roadDistanceM,
    roadMatch,
    roadScore,
    hospitalDistanceM: hospitalDistance === null ? null : Math.round(hospitalDistance),
    schoolDistanceM: schoolDistance === null ? null : Math.round(schoolDistance),
    locationScore: Math.round(locationScore * 1e6) / 1e6,
  };
}

module.exports = classifyLocation;
module.exports.SNAP_METRES = SNAP_METRES;
module.exports.AMBIGUITY_METRES = AMBIGUITY_METRES;
module.exports.NO_ROAD_SCORE = NO_ROAD_SCORE;
module.exports.distanceToWay = distanceToWay;
module.exports.METRES_PER_DEGREE_LAT = METRES_PER_DEGREE_LAT;
