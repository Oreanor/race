import './register-game.mjs';

const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { Ground } = await import('../src/game/Ground.ts');
const { WaterCollisionController } = await import('../src/game/WaterCollisionController.ts');
const { BuildingCollisions } = await import('../src/game/BuildingCollisions.ts');
const { VehicleController } = await import('../src/game/VehicleController.ts');

// Run the production ground, water and contact queries on a single decoded tile.
export function driver(data, at, tile = data.tile) {
  const live = { tile, data };
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    options: { grid: 64 }, liveAt: () => live, tiles: new Map([['test', live]]), footprintQuery: 0,
    landmarkGrounds: new Map(),
  });
  if (!data.buildings) world.eachFootprint = () => {};
  const collisions = new BuildingCollisions();
  collisions.update(at, data.bridgeSolids ? world.buildingsNear(at, 300, 1) : []);
  const vehicle = new VehicleController(at, Math.PI / 2);
  vehicle.speed = 12;
  const game = {
    vehicle, renderVehicle: vehicle, altitude: 10.18, car: { id: 'car', length: 4.4 }, modelPitch: 0, modelRoll: 0,
    collisions, water: new WaterCollisionController(), map: {
      groundAt: (p, h) => world.groundAt(...p, h),
      isDeckAt: (p, h, wet) => world.isDeckAt(...p, h, wet),
    },
    settings: { terrain: true }, hauler: { hangAltitude: null }, wheelSampleTime: 0,
    audio: { splash() {}, land() {} }, combatLayer: { plungeSplash() {} }, isMech: () => false, say() {},
  };
  return { game, ground: new Ground(game), world };
}
