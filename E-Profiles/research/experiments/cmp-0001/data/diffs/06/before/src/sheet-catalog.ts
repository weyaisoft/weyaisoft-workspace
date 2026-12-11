export interface EditionRef {
  catalog: string;
  edition: string;
}

export interface Sheet {
  code: string;
  title?: string;
  scale: number;
}

export interface Manifest {
  revision: string;
  sheets: readonly Sheet[];
}

export interface ManifestStore {
  read(ref: EditionRef): Promise<Manifest | undefined>;
}

export interface SheetSummary {
  code: string;
  label: string;
  scale: number;
}

export interface CatalogPage {
  revision: string;
  total: number;
  items: SheetSummary[];
}

function summarize(sheet: Sheet): SheetSummary {
  const title = sheet.title?.trim();
  return {
    code: sheet.code,
    label: title || sheet.code,
    scale: sheet.scale,
  };
}

function pageBounds(offset: number, limit: number): void {
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new RangeError("offset must be a non-negative integer");
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError("limit must be between 1 and 100");
  }
}

export class SheetCatalog {
  private readonly store: ManifestStore;

  constructor(store: ManifestStore) {
    this.store = store;
  }

  async page(
    ref: EditionRef,
    offset: number,
    limit: number,
  ): Promise<CatalogPage | undefined> {
    pageBounds(offset, limit);
    const manifest = await this.store.read(ref);
    if (!manifest) {
      return undefined;
    }

    return {
      revision: manifest.revision,
      total: manifest.sheets.length,
      items: manifest.sheets.slice(offset, offset + limit).map(summarize),
    };
  }

  async lookup(
    ref: EditionRef,
    code: string,
  ): Promise<SheetSummary | undefined> {
    const manifest = await this.store.read(ref);
    const sheet = manifest?.sheets.find((item) => item.code === code);
    return sheet && summarize(sheet);
  }
}
