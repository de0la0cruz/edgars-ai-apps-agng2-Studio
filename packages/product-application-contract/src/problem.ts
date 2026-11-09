/** RFC 9457-compatible problem details used by product application contracts. */
export type ProblemDetails = {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  code: string;
  operationId?: string;
  requestDigest?: string;
  reconciliationRef?: string;
};

export function problem(
  status: number,
  code: string,
  title: string,
  detail: string,
  extra: Partial<ProblemDetails> = {},
): ProblemDetails {
  return {
    type: `https://agng.local/problems/${code}`,
    title,
    status,
    detail,
    code,
    ...extra,
  };
}
