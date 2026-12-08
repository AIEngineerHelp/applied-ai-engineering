// The agent's steps, in order. Kept free of imports so the console can use it without LangGraph.
export const STEPS = ["triage", "lookup_order", "check_policy", "approval", "issue_refund", "draft_email", "send_email", "close_ticket"] as const;
export type Step = (typeof STEPS)[number];
