/** Why the approve and reject buttons are disabled, one entry per distinct message. */
export function decisionBlockReasons(input: {
  canApprove: boolean;
  canReject: boolean;
  /** Shown when approving is blocked. */
  approveReason: string;
  /** The server's general reason; may repeat the approve one word for word. */
  blockedReason: string | null;
}): string[] {
  const reasons: string[] = [];
  if (!input.canApprove) reasons.push(input.approveReason);
  if (!input.canReject && input.blockedReason) reasons.push(input.blockedReason);
  return [...new Set(reasons.map((r) => r.trim()))];
}
