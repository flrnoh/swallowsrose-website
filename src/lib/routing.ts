// Road routing for the "Streckensuche" — runs entirely in the browser, no
// external service. Network: public/geo/strassen.json (DE/AT motorways, trunk
// and primary roads, derived from OpenStreetMap, ODbL; taken from Dominik's
// booking tool). Format: row 0 = nodes [lng*1e4, lat*1e4, …], every further row
// = edge [from, to, km*10, min*10, class, dx, dy, …] with delta-encoded
// intermediate points.
export type Point = { lat: number; lng: number };
export type Leg = { km: number; min: number };
type Access = { node: number; km: number; min: number }[];
/** Shortest driving times from one origin to every node. */
export type Tree = { origin: Point; min: Float64Array; km: Float64Array; via: Int32Array };

// Getting on/off the network: straight line × 1.3 at 45 km/h.
const DETOUR = 1.3;
const ACCESS_KMH = 45;
const DIRECT_MAX_KM = 12; // short hops may skip the network altogether
const MAX_ACCESS_KM = 80; // further from any road = outside the network

const flatKm = (a: Point, lat: number, lng: number) =>
  Math.hypot((a.lng - lng) * 111.32 * Math.cos((((a.lat + lat) / 2) * Math.PI) / 180), (a.lat - lat) * 110.57);

export class RoadNetwork {
  private nodes: number[];
  private edges: number[][];
  private adj: [number, number][][];
  private count: number;

  constructor(rows: number[][]) {
    this.nodes = rows[0];
    this.edges = rows.slice(1);
    this.count = this.nodes.length / 2;
    this.adj = Array.from({ length: this.count }, () => []);
    this.edges.forEach((e, i) => {
      this.adj[e[0]].push([e[1], i]);
      this.adj[e[1]].push([e[0], i]);
    });
  }

  /** The nearest nodes with the estimated way to reach them. */
  access(p: Point, k = 5): Access {
    const best: [number, number][] = [];
    for (let i = 0; i < this.count; i++) {
      const d = flatKm(p, this.nodes[2 * i + 1] / 1e4, this.nodes[2 * i] / 1e4);
      if (best.length === k && d >= best[k - 1][1]) continue;
      best.push([i, d]);
      best.sort((a, b) => a[1] - b[1]);
      if (best.length > k) best.pop();
    }
    return best
      .filter(([, d]) => d <= MAX_ACCESS_KM)
      .map(([node, d]) => ({ node, km: d * DETOUR, min: ((d * DETOUR) / ACCESS_KMH) * 60 }));
  }

  /** Dijkstra by driving time. */
  from(origin: Point): Tree {
    const min = new Float64Array(this.count).fill(Infinity);
    const km = new Float64Array(this.count);
    const via = new Int32Array(this.count).fill(-1);
    const heap: [number, number][] = [];
    const push = (item: [number, number]) => {
      let i = heap.push(item) - 1;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (heap[parent][0] <= heap[i][0]) break;
        [heap[parent], heap[i]] = [heap[i], heap[parent]];
        i = parent;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
          let m = i;
          for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    for (const a of this.access(origin)) {
      min[a.node] = a.min;
      km[a.node] = a.km;
      push([a.min, a.node]);
    }
    while (heap.length) {
      const [cost, i] = pop();
      if (cost > min[i]) continue;
      for (const [j, e] of this.adj[i]) {
        const next = cost + this.edges[e][3] / 10;
        if (next < min[j]) {
          min[j] = next;
          km[j] = km[i] + this.edges[e][2] / 10;
          via[j] = e;
          push([next, j]);
        }
      }
    }
    return { origin, min, km, via };
  }

  private arrive(tree: Tree, p: Point, access: Access): Leg & { node: number } {
    const direct = flatKm(tree.origin, p.lat, p.lng) * DETOUR;
    let best = { km: direct, min: direct > DIRECT_MAX_KM ? Infinity : (direct / ACCESS_KMH) * 60, node: -1 };
    for (const a of access) {
      const min = tree.min[a.node] + a.min;
      if (min < best.min) best = { km: tree.km[a.node] + a.km, min, node: a.node };
    }
    return best;
  }

  /** Distance + time from the tree's origin; `min` is Infinity if unreachable. */
  to(tree: Tree, p: Point, access: Access = this.access(p)): Leg {
    const { km, min } = this.arrive(tree, p, access);
    return { km, min };
  }

  /** Road geometry from the tree's origin to p. */
  line(tree: Tree, p: Point): Point[] {
    const out: Point[] = [p];
    let i = this.arrive(tree, p, this.access(p)).node;
    while (i >= 0) {
      out.push({ lat: this.nodes[2 * i + 1] / 1e4, lng: this.nodes[2 * i] / 1e4 });
      const e = tree.via[i];
      if (e < 0) break;
      const g = this.edges[e];
      let x = this.nodes[2 * g[0]];
      let y = this.nodes[2 * g[0] + 1];
      const mid: Point[] = [];
      for (let j = 5; j < g.length; j += 2) {
        x += g[j];
        y += g[j + 1];
        mid.push({ lat: y / 1e4, lng: x / 1e4 });
      }
      const arrivedAtEnd = g[1] === i;
      if (arrivedAtEnd) mid.reverse();
      out.push(...mid);
      i = arrivedAtEnd ? g[0] : g[1];
    }
    out.push(tree.origin);
    return out.reverse();
  }
}
