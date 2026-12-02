/**
 * High-Performance Spatial Hash
 *
 * Uses packed 32-bit integer cell keys and plain arrays per cell (zero string
 * allocations, zero Set-to-Array copies, zero pair-dedup string sorting).
 * Preserves full SpatialHash public API compatibility.
 */

const KEY_BIAS = 32768;

function packKey(cx, cy) {
    return ((cx + KEY_BIAS) << 16) | ((cy + KEY_BIAS) & 0xffff);
}

const ADJACENT_OFFSETS = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1]
];

export class SpatialHash {
    constructor(cellSize = 50) {
        this.cellSize = cellSize;
        this.invCellSize = 1 / cellSize;
        this.cells = new Map();       // intKey -> Entity[]
        this.cellCoords = new Map();  // intKey -> [cx, cy]
        this.entityCells = new Map(); // entity.id -> intKey
    }

    _hash(x, y) {
        return packKey(Math.floor(x * this.invCellSize), Math.floor(y * this.invCellSize));
    }

    _getCellCoords(x, y) {
        return {
            cx: Math.floor(x * this.invCellSize),
            cy: Math.floor(y * this.invCellSize)
        };
    }

    clear() {
        this.cells.clear();
        this.cellCoords.clear();
        this.entityCells.clear();
    }

    insert(entity) {
        if (!entity || !entity.position) return;

        const cx = Math.floor(entity.position.x * this.invCellSize);
        const cy = Math.floor(entity.position.y * this.invCellSize);
        const key = packKey(cx, cy);

        const oldKey = this.entityCells.get(entity.id);
        if (oldKey !== undefined) {
            if (oldKey === key) return;
            const oldCell = this.cells.get(oldKey);
            if (oldCell) {
                const idx = oldCell.indexOf(entity);
                if (idx !== -1) {
                    const last = oldCell.pop();
                    if (idx < oldCell.length) oldCell[idx] = last;
                }
                if (oldCell.length === 0) {
                    this.cells.delete(oldKey);
                    this.cellCoords.delete(oldKey);
                }
            }
        }

        let cell = this.cells.get(key);
        if (!cell) {
            cell = [];
            this.cells.set(key, cell);
            this.cellCoords.set(key, [cx, cy]);
        }
        cell.push(entity);
        this.entityCells.set(entity.id, key);
    }

    remove(entity) {
        if (!entity) return;
        const key = this.entityCells.get(entity.id);
        if (key === undefined) return;

        const cell = this.cells.get(key);
        if (cell) {
            const idx = cell.indexOf(entity);
            if (idx !== -1) {
                const last = cell.pop();
                if (idx < cell.length) cell[idx] = last;
            }
            if (cell.length === 0) {
                this.cells.delete(key);
                this.cellCoords.delete(key);
            }
        }
        this.entityCells.delete(entity.id);
    }

    update(entity) {
        this.insert(entity);
    }

    updateAll(entities) {
        this.clear();
        for (let i = 0; i < entities.length; i++) {
            this.insert(entities[i]);
        }
    }

    query(x, y, radius, filter = null) {
        const results = [];
        const radiusSq = radius * radius;
        const cellsToCheck = Math.ceil(radius * this.invCellSize);
        const cx = Math.floor(x * this.invCellSize);
        const cy = Math.floor(y * this.invCellSize);

        for (let dx = -cellsToCheck; dx <= cellsToCheck; dx++) {
            const ncx = cx + dx;
            for (let dy = -cellsToCheck; dy <= cellsToCheck; dy++) {
                const cell = this.cells.get(packKey(ncx, cy + dy));
                if (!cell) continue;
                for (let i = 0; i < cell.length; i++) {
                    const entity = cell[i];
                    const ex = entity.position.x - x;
                    const ey = entity.position.y - y;
                    if (ex * ex + ey * ey <= radiusSq) {
                        if (!filter || filter(entity)) {
                            results.push(entity);
                        }
                    }
                }
            }
        }
        return results;
    }

    queryWithDistSq(x, y, radius, options = {}) {
        const results = [];
        const radiusSq = radius * radius;
        const cellsToCheck = Math.ceil(radius * this.invCellSize);
        const cx = Math.floor(x * this.invCellSize);
        const cy = Math.floor(y * this.invCellSize);
        const excludeEntity = options.exclude || null;
        const filter = options.filter || null;

        for (let dx = -cellsToCheck; dx <= cellsToCheck; dx++) {
            const ncx = cx + dx;
            for (let dy = -cellsToCheck; dy <= cellsToCheck; dy++) {
                const cell = this.cells.get(packKey(ncx, cy + dy));
                if (!cell) continue;
                for (let i = 0; i < cell.length; i++) {
                    const entity = cell[i];
                    if (entity === excludeEntity) continue;
                    const ex = entity.position.x - x;
                    const ey = entity.position.y - y;
                    const distSq = ex * ex + ey * ey;
                    if (distSq <= radiusSq) {
                        if (!filter || filter(entity)) {
                            results.push({ entity, distSq });
                        }
                    }
                }
            }
        }
        return results;
    }

    batchQueryNeighbors(entities, radius) {
        const neighborMap = new Map();
        const radiusSq = radius * radius;
        for (let i = 0; i < entities.length; i++) {
            neighborMap.set(entities[i].id, []);
        }

        for (const cell of this.cells.values()) {
            const len = cell.length;
            for (let i = 0; i < len; i++) {
                const a = cell[i];
                const listA = neighborMap.get(a.id);
                if (!listA) continue;
                for (let j = i + 1; j < len; j++) {
                    const b = cell[j];
                    const listB = neighborMap.get(b.id);
                    if (!listB) continue;
                    const dx = a.position.x - b.position.x;
                    const dy = a.position.y - b.position.y;
                    if (dx * dx + dy * dy <= radiusSq) {
                        listA.push(b);
                        listB.push(a);
                    }
                }
            }
        }
        return neighborMap;
    }

    queryWithDistance(x, y, radius, filter = null) {
        const results = [];
        const radiusSq = radius * radius;
        const cellsToCheck = Math.ceil(radius * this.invCellSize);
        const cx = Math.floor(x * this.invCellSize);
        const cy = Math.floor(y * this.invCellSize);

        for (let dx = -cellsToCheck; dx <= cellsToCheck; dx++) {
            const ncx = cx + dx;
            for (let dy = -cellsToCheck; dy <= cellsToCheck; dy++) {
                const cell = this.cells.get(packKey(ncx, cy + dy));
                if (!cell) continue;
                for (let i = 0; i < cell.length; i++) {
                    const entity = cell[i];
                    const ex = entity.position.x - x;
                    const ey = entity.position.y - y;
                    const distSq = ex * ex + ey * ey;
                    if (distSq <= radiusSq) {
                        if (!filter || filter(entity)) {
                            results.push({
                                entity,
                                distance: Math.sqrt(distSq),
                                distanceSquared: distSq
                            });
                        }
                    }
                }
            }
        }

        results.sort((a, b) => a.distanceSquared - b.distanceSquared);
        return results;
    }

    findNearest(x, y, maxRadius = Infinity, filter = null) {
        let nearest = null;
        let nearestDistSq = Infinity;
        let searchRadius = this.cellSize;

        while (searchRadius <= maxRadius) {
            const results = this.query(x, y, searchRadius, filter);
            for (let i = 0; i < results.length; i++) {
                const entity = results[i];
                const dx = entity.position.x - x;
                const dy = entity.position.y - y;
                const distSq = dx * dx + dy * dy;
                if (distSq < nearestDistSq) {
                    nearestDistSq = distSq;
                    nearest = entity;
                }
            }
            if (nearest) break;
            searchRadius *= 2;
        }
        return nearest;
    }

    queryRect(x1, y1, x2, y2, filter = null) {
        const results = [];
        const minX = Math.min(x1, x2);
        const maxX = Math.max(x1, x2);
        const minY = Math.min(y1, y2);
        const maxY = Math.max(y1, y2);
        const cx1 = Math.floor(minX * this.invCellSize);
        const cy1 = Math.floor(minY * this.invCellSize);
        const cx2 = Math.floor(maxX * this.invCellSize);
        const cy2 = Math.floor(maxY * this.invCellSize);

        for (let cx = cx1; cx <= cx2; cx++) {
            for (let cy = cy1; cy <= cy2; cy++) {
                const cell = this.cells.get(packKey(cx, cy));
                if (!cell) continue;
                for (let i = 0; i < cell.length; i++) {
                    const entity = cell[i];
                    const ex = entity.position.x;
                    const ey = entity.position.y;
                    if (ex >= minX && ex <= maxX && ey >= minY && ey <= maxY) {
                        if (!filter || filter(entity)) {
                            results.push(entity);
                        }
                    }
                }
            }
        }
        return results;
    }

    /**
     * Get all unique potential collision pairs (same cell + 4 half-space neighbors).
     * Because each entity belongs to strictly one cell and the 4 offsets cover
     * every unordered cell pair exactly once, ZERO string sorting or Set dedup is needed!
     */
    getPotentialCollisions() {
        const pairs = [];

        for (const [key, cell] of this.cells) {
            const len = cell.length;
            // Pairs within the same cell
            for (let i = 0; i < len; i++) {
                const a = cell[i];
                for (let j = i + 1; j < len; j++) {
                    pairs.push([a, cell[j]]);
                }
            }

            // Pairs with 4 forward half-space neighbor cells
            const coords = this.cellCoords.get(key);
            const cx = coords[0];
            const cy = coords[1];

            for (let o = 0; o < 4; o++) {
                const adjCell = this.cells.get(packKey(cx + ADJACENT_OFFSETS[o][0], cy + ADJACENT_OFFSETS[o][1]));
                if (!adjCell) continue;
                const adjLen = adjCell.length;
                for (let i = 0; i < len; i++) {
                    const a = cell[i];
                    for (let j = 0; j < adjLen; j++) {
                        pairs.push([a, adjCell[j]]);
                    }
                }
            }
        }

        return pairs;
    }

    getNeighborsInCell(entity) {
        if (!entity) return [];
        const key = this.entityCells.get(entity.id);
        if (key === undefined) return [];
        const cell = this.cells.get(key);
        if (!cell) return [];
        return cell.filter(e => e !== entity);
    }

    getEntityCount() {
        return this.entityCells.size;
    }

    getCellCount() {
        return this.cells.size;
    }

    getStats() {
        let maxCellSize = 0;
        let totalEntities = 0;
        for (const cell of this.cells.values()) {
            totalEntities += cell.length;
            if (cell.length > maxCellSize) maxCellSize = cell.length;
        }
        return {
            entityCount: this.entityCells.size,
            cellCount: this.cells.size,
            avgEntitiesPerCell: this.cells.size > 0 ? totalEntities / this.cells.size : 0,
            maxCellSize
        };
    }

    getActiveCells() {
        const active = [];
        for (const [key, cell] of this.cells) {
            const coords = this.cellCoords.get(key);
            active.push({
                x: coords[0] * this.cellSize,
                y: coords[1] * this.cellSize,
                size: this.cellSize,
                count: cell.length
            });
        }
        return active;
    }
}

/**
 * QuadTree implementation (retained for optional compatibility)
 */
export class QuadTree {
    constructor(bounds, capacity = 4) {
        this.bounds = bounds;
        this.capacity = capacity;
        this.entities = [];
        this.divided = false;
        this.northeast = null;
        this.northwest = null;
        this.southeast = null;
        this.southwest = null;
    }

    subdivide() {
        const { x, y, width, height } = this.bounds;
        const hw = width / 2;
        const hh = height / 2;
        this.northeast = new QuadTree({ x: x + hw, y, width: hw, height: hh }, this.capacity);
        this.northwest = new QuadTree({ x, y, width: hw, height: hh }, this.capacity);
        this.southeast = new QuadTree({ x: x + hw, y: y + hh, width: hw, height: hh }, this.capacity);
        this.southwest = new QuadTree({ x, y: y + hh, width: hw, height: hh }, this.capacity);
        this.divided = true;
    }

    contains(entity) {
        const { x, y, width, height } = this.bounds;
        return entity.position.x >= x &&
            entity.position.x < x + width &&
            entity.position.y >= y &&
            entity.position.y < y + height;
    }

    insert(entity) {
        if (!this.contains(entity)) return false;
        if (this.entities.length < this.capacity) {
            this.entities.push(entity);
            return true;
        }
        if (!this.divided) this.subdivide();
        return this.northeast.insert(entity) ||
            this.northwest.insert(entity) ||
            this.southeast.insert(entity) ||
            this.southwest.insert(entity);
    }

    query(range, found = []) {
        if (!this.intersects(range)) return found;
        for (const entity of this.entities) {
            if (entity.position.x >= range.x &&
                entity.position.x < range.x + range.width &&
                entity.position.y >= range.y &&
                entity.position.y < range.y + range.height) {
                found.push(entity);
            }
        }
        if (this.divided) {
            this.northwest.query(range, found);
            this.northeast.query(range, found);
            this.southwest.query(range, found);
            this.southeast.query(range, found);
        }
        return found;
    }

    intersects(range) {
        return !(range.x > this.bounds.x + this.bounds.width ||
            range.x + range.width < this.bounds.x ||
            range.y > this.bounds.y + this.bounds.height ||
            range.y + range.height < this.bounds.y);
    }

    clear() {
        this.entities = [];
        this.divided = false;
        this.northeast = null;
        this.northwest = null;
        this.southeast = null;
        this.southwest = null;
    }
}
