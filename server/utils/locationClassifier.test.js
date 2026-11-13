const test = require('node:test');
const assert = require('node:assert/strict');
const classifyLocation = require('./locationClassifier');
const { METRES_PER_DEGREE_LAT, NO_ROAD_SCORE } = require('./locationClassifier');

const pin = { lat: 12.97, lon: 77.59 };

function northLat(metres) {
  return pin.lat + metres / METRES_PER_DEGREE_LAT;
}

function wayNorth(metres, highway, id) {
  const lat = northLat(metres);
  return {
    id,
    highway,
    points: [
      { lat, lon: pin.lon - 0.01 },
      { lat, lon: pin.lon + 0.01 },
    ],
  };
}

function placeNorth(metres, amenity) {
  return {
    amenity,
    points: [{ lat: northLat(metres), lon: pin.lon }],
  };
}

function classify(ways, facilities) {
  return classifyLocation(pin.lat, pin.lon, { ways, facilities });
}

test('a carriageway within 25 metres is accepted', () => {
  const residential = classify([wayNorth(12, 'residential', 1)], []);
  const highway = classify([wayNorth(18, 'motorway', 2)], []);

  assert.equal(residential.roadMatch, 'snapped');
  assert.equal(residential.roadClass, 'residential');
  assert.equal(residential.roadScore, 0.2);
  assert.equal(residential.roadDistanceM, 12);
  assert.equal(residential.locationScore, 0.2);

  assert.equal(highway.roadClass, 'highway');
  assert.equal(highway.roadScore, 1);
  assert.equal(highway.roadDistanceM, 18);
});

test('a carriageway beyond 25 metres is not accepted', () => {
  const result = classify([wayNorth(30, 'motorway', 9)], []);

  assert.equal(result.roadMatch, 'none');
  assert.equal(result.roadClass, null);
  assert.equal(result.roadScore, NO_ROAD_SCORE);
  assert.equal(result.locationScore, NO_ROAD_SCORE);
});

test('a footpath is ignored and does not hide the road beside it', () => {
  const besideRoad = classify([
    wayNorth(4, 'footway', 1),
    wayNorth(16, 'residential', 2),
  ], []);
  const roadTooFar = classify([
    wayNorth(4, 'path', 1),
    wayNorth(28, 'motorway', 2),
  ], []);

  assert.equal(besideRoad.roadClass, 'residential');
  assert.equal(besideRoad.roadOsmId, 2);
  assert.equal(besideRoad.roadDistanceM, 16);
  assert.equal(roadTooFar.roadMatch, 'none');
  assert.equal(roadTooFar.locationScore, NO_ROAD_SCORE);
});

test('a closer service road is not upgraded because a highway is nearby', () => {
  const clearlyCloser = classify([
    wayNorth(6, 'service', 1),
    wayNorth(22, 'motorway', 2),
  ], []);
  const bothClose = classify([
    wayNorth(6, 'service', 1),
    wayNorth(12, 'motorway', 2),
  ], []);

  assert.equal(clearlyCloser.roadMatch, 'snapped');
  assert.equal(clearlyCloser.roadClass, 'residential');
  assert.equal(clearlyCloser.roadOsmId, 1);
  assert.equal(bothClose.roadMatch, 'ambiguous');
  assert.equal(bothClose.roadClass, 'residential');
  assert.equal(bothClose.roadScore, 0.2);
});

test('an intersection uses the lower class when both roads are in the ambiguity group', () => {
  const mixed = classify([
    wayNorth(10, 'residential', 1),
    wayNorth(14, 'primary', 2),
  ], []);
  const clearlyArterial = classify([
    wayNorth(10, 'primary', 2),
    wayNorth(24, 'residential', 1),
  ], []);
  const rampAndStreet = classify([
    wayNorth(10, 'motorway_link', 3),
    wayNorth(14, 'residential', 4),
  ], []);
  const rampOnly = classify([wayNorth(10, 'motorway_link', 3)], []);

  assert.equal(mixed.roadMatch, 'ambiguous');
  assert.equal(mixed.roadClass, 'residential');
  assert.equal(clearlyArterial.roadMatch, 'snapped');
  assert.equal(clearlyArterial.roadClass, 'arterial');
  assert.equal(clearlyArterial.roadScore, 0.75);
  assert.equal(rampAndStreet.roadClass, 'residential');
  assert.equal(rampOnly.roadClass, 'highway');
  assert.equal(rampOnly.roadScore, 1);
});

test('the nearest hospital and school are combined without adding past 1', () => {
  const hospitalOnly = classify(
    [wayNorth(10, 'residential', 1)],
    [placeNorth(40, 'hospital'), placeNorth(100, 'hospital')]
  );
  const both = classify(
    [wayNorth(10, 'residential', 1)],
    [placeNorth(40, 'hospital'), placeNorth(80, 'school')]
  );
  const tooFar = classify(
    [wayNorth(10, 'residential', 1)],
    [placeNorth(310, 'hospital'), placeNorth(260, 'college')]
  );
  const hospitalImportance = 0.7 * (1 - 40 / 300);
  const schoolImportance = 0.5 * (1 - 80 / 250);
  const combined = 1 - (1 - hospitalImportance) * (1 - schoolImportance);

  assert.equal(hospitalOnly.hospitalDistanceM, 40);
  assert.equal(hospitalOnly.schoolDistanceM, null);
  assert.ok(Math.abs(hospitalOnly.locationScore - (0.2 + 0.8 * hospitalImportance)) < 1e-6);
  assert.equal(both.schoolDistanceM, 80);
  assert.ok(Math.abs(both.locationScore - (0.2 + 0.8 * combined)) < 1e-6);
  assert.ok(both.locationScore < 1);
  assert.equal(tooFar.hospitalDistanceM, null);
  assert.equal(tooFar.schoolDistanceM, null);
  assert.equal(tooFar.locationScore, 0.2);
});

test('a successful lookup with no road and no facility scores 0.25', () => {
  const result = classify([], []);

  assert.equal(result.roadMatch, 'none');
  assert.equal(result.locationScore, 0.25);
});
