export const createBatches = <T>(records: T[], batchSize = 15): T[][] => {
  if (!Array.isArray(records) || records.length === 0) return [];
  const batches: T[][] = [];
  for (let i = 0; i < records.length; i += batchSize) {
    batches.push(records.slice(i, i + batchSize));
  }
  return batches;
};

export const withRetry = async <T>(
  taskFn: () => Promise<T>,
  maxRetries = 3,
  initialDelayMs = 1500
): Promise<T> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await taskFn();
    } catch (error) {
      lastError = error;
      if (attempt < maxRetries) {
        const delay = initialDelayMs * Math.pow(2, attempt - 1) + Math.random() * 500;
        await new Promise((res) => setTimeout(res, delay));
      }
    }
  }
  throw lastError;
};
