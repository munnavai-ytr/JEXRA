/**
 * Races `promise` against a `ms` millisecond timeout, rejecting with an Error naming `label`
 * if the timeout expires first and always clearing its timer once settled.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  const timeoutMs = Math.max(0, ms);
  let timer: ReturnType<typeof setTimeout> | null = null;

  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      timer = null;
      reject(new Error(`${label} timed out after ${timeoutMs} ms`));
    }, timeoutMs);

    promise.then(
      (value) => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(value);
      },
      (err) => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        reject(err);
      }
    );
  });
}
