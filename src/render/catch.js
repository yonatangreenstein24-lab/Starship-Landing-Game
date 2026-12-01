// Catch guide for the final approach: a drop line from each catch pin down to the
// arm-top plane, a target ring where it will meet that plane, and a marker on each
// yellow rail where that pin will land. Green = the catch check would pass (same
// TOWER tolerances as evaluateCatch), amber = it would not.
import * as THREE from 'three';
import { TOWER } from '../sim/constants.js';
import { pinPoint, tiltFromVertical } from '../sim/vehicle.js';

const GO = new THREE.Color(0x5fdc8f), WARN = new THREE.Color(0xffb547);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function buildCatchGuide(scene) {
  const group = new THREE.Group();
  const lineMat = new THREE.MeshBasicMaterial({ color: GO, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
  const ringMat = new THREE.MeshBasicMaterial({ color: GO, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const lineGeo = new THREE.CylinderGeometry(0.16, 0.16, 1, 6);
  lineGeo.translate(0, 0.5, 0);
  const ringGeo = new THREE.RingGeometry(0.75, 1.25, 40);
  ringGeo.rotateX(-Math.PI / 2);
  const items = [];
  for (let i = 0; i < 2; i++) {
    const line = new THREE.Mesh(lineGeo, lineMat);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    line.renderOrder = ring.renderOrder = 7;
    group.add(line, ring);
    items.push({ line, ring });
  }
  // Catch window for the centre of the pin line (catchX +/- catchXTol, +/- catchZTol), in the gap.
  const x0 = TOWER.catchX - TOWER.catchXTol, x1 = TOWER.catchX + TOWER.catchXTol, z = TOWER.catchZTol;
  const winGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(x0, 0, -z), new THREE.Vector3(x1, 0, -z), new THREE.Vector3(x1, 0, z), new THREE.Vector3(x0, 0, z),
  ]);
  const winMat = new THREE.LineBasicMaterial({ color: GO, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
  const win = new THREE.LineLoop(winGeo, winMat);
  win.renderOrder = 7;
  group.add(win);
  scene.add(group);
  return { group, items, lineMat, ringMat, win, winMat, vis: 0, flash: 0 };
}

const _w = new THREE.Vector3(), _l = new THREE.Vector3();

/** Update from the active vehicle model and game state. Returns the guide visibility (0..1). */
export function updateCatchGuide(cg, site, model, game, dt) {
  const v = game.vehicle;
  let want = 0;
  let ok = false;
  let pp = null;
  if (v && model && game.phase === 'flight' && !v.destroyed && v.flipped) {
    pp = pinPoint(v);
    const h = pp.y - game.tower.top;
    const horiz = Math.hypot(pp.x - TOWER.catchX, pp.z);
    want = smooth(95, 55, h) * smooth(75, 40, horiz) * (h > -1 ? 1 : 0);
    const R = game.rules || TOWER;
    ok = Math.abs(pp.x - TOWER.catchX) <= R.catchXTol && Math.abs(pp.z) <= R.catchZTol && tiltFromVertical(v) <= R.maxTilt;
  }
  cg.vis += (want - cg.vis) * Math.min(1, dt * 6);
  if (game.tower.status === 'caught') cg.flash = Math.max(0, cg.flash - dt * 0.8);
  const col = ok ? GO : WARN;
  cg.lineMat.color.copy(col); cg.ringMat.color.copy(col);
  cg.lineMat.opacity = 0.7 * cg.vis;
  cg.ringMat.opacity = 0.9 * cg.vis;
  cg.winMat.color.copy(col);
  cg.winMat.opacity = 0.8 * cg.vis;
  cg.group.visible = cg.vis > 0.01;
  const top = game.tower.top - game.tower.dip;
  cg.win.position.set(0, top + 0.25, 0);
  const RR = game.rules || TOWER;
  cg.win.scale.set(RR.catchXTol / TOWER.catchXTol, 1, RR.catchZTol / TOWER.catchZTol);
  if (cg.group.visible) {
    model.root.updateMatrixWorld();
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 1 : -1;
      _w.set(0, v.spec.pinOffset, s * (v.spec.radius + TOWER.pinReach * 0.5)).applyMatrix4(model.root.matrixWorld);
      const it = cg.items[i];
      const len = Math.max(0.01, _w.y - top);
      it.line.position.set(_w.x, top, _w.z);
      it.line.scale.set(1, len, 1);
      it.ring.position.set(_w.x, top + 0.06, _w.z);
    }
  }
  // Rail markers: where each pin would come down on its arm's yellow rail.
  for (const arm of site.arms) {
    let mv = 0;
    if ((cg.vis > 0.01 || cg.flash > 0) && v && model) {
      model.root.updateMatrixWorld();
      const s = arm.side;
      _w.set(0, v.spec.pinOffset, s * (v.spec.radius + TOWER.pinReach * 0.5)).applyMatrix4(model.root.matrixWorld);
      arm.group.updateMatrixWorld();
      _l.copy(_w);
      arm.group.worldToLocal(_l);
      const onRail = Math.abs(_l.z - arm.railZ) < 1.25 && _l.x > arm.d0 - 0.8 && _l.x < arm.d1 + 0.8;
      if (onRail) {
        arm.marker.position.x = Math.min(arm.d1 - 0.6, Math.max(arm.d0 + 0.6, _l.x));
        mv = cg.vis;
      }
    }
    arm.marker.material.color.copy(ok || cg.flash > 0 ? GO : WARN);
    arm.marker.material.opacity = Math.max(mv * 0.85, cg.flash);
    arm.railMat.emissiveIntensity = 0.0 + 0.9 * (ok ? cg.vis : 0) + 2.5 * cg.flash;
  }
  if (model && model.pinMark) model.pinMark.emissiveIntensity = 0.6 + 2.0 * cg.vis + 3 * cg.flash;
  return cg.vis;
}

/** Called once when the tower registers a catch. */
export function flashCatch(cg) { cg.flash = 1; }
