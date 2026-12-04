/** Small shared presentational helpers for the agents pages. */
export function Banner({ msg, error }: { msg?: string; error?: string }) {
  if (error) return <div role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>;
  if (msg) return <div role="status" className="mt-4 rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">{msg}</div>;
  return null;
}
