import {
  DEFAULT_ERASER_LOADOUT,
  ERASER_CATALOG,
  ERASER_LIST,
  PEN_CATALOG,
  PEN_LIST,
  type EraserLoadout,
  type EraserSpec,
  type EraserSpecId,
  type PenSpec,
  type PenSpecId
} from '../data/EraserCatalog';

const STORAGE_KEY = 'eraser_curling_equipment_v1';

/**
 * 消しゴム・発射ペン装備およびハイスコアの Repository
 * MVVM + Repository パターンに従い、データ取得・永続化を抽象化する。
 */
export interface EraserProgressRecord {
  readonly loadout: EraserLoadout;
  readonly bestTargetScore: number;
  readonly battleWins: number;
}

const DEFAULT_RECORD: EraserProgressRecord = {
  loadout: DEFAULT_ERASER_LOADOUT,
  bestTargetScore: 0,
  battleWins: 0
};

export class EraserEquipmentRepository {
  private record: EraserProgressRecord;

  public constructor() {
    this.record = this.load();
  }

  public getAllErasers(): ReadonlyArray<EraserSpec> {
    return ERASER_LIST;
  }

  public getAllPens(): ReadonlyArray<PenSpec> {
    return PEN_LIST;
  }

  public getEraser(id: EraserSpecId): EraserSpec {
    return ERASER_CATALOG[id] ?? ERASER_CATALOG.mono_new;
  }

  public getPen(id: PenSpecId): PenSpec {
    return PEN_CATALOG[id] ?? PEN_CATALOG.std_ballpen;
  }

  public getLoadout(): EraserLoadout {
    return this.record.loadout;
  }

  public getBestTargetScore(): number {
    return this.record.bestTargetScore;
  }

  public getBattleWins(): number {
    return this.record.battleWins;
  }

  public setEraser(eraserId: EraserSpecId): EraserLoadout {
    this.record = {
      ...this.record,
      loadout: { ...this.record.loadout, eraserId }
    };
    this.save();
    return this.record.loadout;
  }

  public setPen(penId: PenSpecId): EraserLoadout {
    this.record = {
      ...this.record,
      loadout: { ...this.record.loadout, penId }
    };
    this.save();
    return this.record.loadout;
  }

  public recordTargetScore(score: number): boolean {
    if (score > this.record.bestTargetScore) {
      this.record = { ...this.record, bestTargetScore: Math.round(score) };
      this.save();
      return true;
    }
    return false;
  }

  public recordBattleWin(): void {
    this.record = { ...this.record, battleWins: this.record.battleWins + 1 };
    this.save();
  }

  private load(): EraserProgressRecord {
    try {
      if (typeof localStorage === 'undefined') return DEFAULT_RECORD;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return DEFAULT_RECORD;
      const parsed = JSON.parse(raw) as Partial<EraserProgressRecord>;
      const eraserId =
        parsed.loadout?.eraserId && parsed.loadout.eraserId in ERASER_CATALOG
          ? parsed.loadout.eraserId
          : DEFAULT_ERASER_LOADOUT.eraserId;
      const penId =
        parsed.loadout?.penId && parsed.loadout.penId in PEN_CATALOG
          ? parsed.loadout.penId
          : DEFAULT_ERASER_LOADOUT.penId;
      return {
        loadout: { eraserId, penId },
        bestTargetScore: typeof parsed.bestTargetScore === 'number' ? parsed.bestTargetScore : 0,
        battleWins: typeof parsed.battleWins === 'number' ? parsed.battleWins : 0
      };
    } catch {
      return DEFAULT_RECORD;
    }
  }

  private save(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.record));
    } catch {
      // ignore storage quota errors
    }
  }
}
