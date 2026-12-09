/** The tabs of the agent page. Kept out of the client component so the server page can read it. */
export const AGENT_TABS = [["script", "Script"], ["details", "Details to note"], ["results", "Results"], ["dashboard", "Dashboard"], ["test", "Test and share"]] as const;
export type AgentTab = (typeof AGENT_TABS)[number][0];
