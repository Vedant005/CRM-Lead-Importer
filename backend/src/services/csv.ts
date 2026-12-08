import { ParsedDataset, parseDatasetFile } from "@dataweave/core";

export type { ParsedDataset };

/**
 * Backward-compatible CSV/TSV/JSON parser wrapper delegating to @dataweave/core.
 */
export const parseCSV = (filePath: string, autoCleanup = false): Promise<ParsedDataset> => {
  return parseDatasetFile(filePath, autoCleanup);
};
