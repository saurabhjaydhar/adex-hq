// Static description of each module (what autopilot does by itself / what always asks you). Not data — config.
export const MODULE_INFO: Record<string, { short: string; route: string; auto: string[]; ask: string[]; ready: boolean }> = {
  ge: {
    short: "GE", route: "/ge", ready: true,
    auto: ["Classify + analyse new products (7 stages)", "Second model reviews ads before use", "Pause ads at 2× target CPL (when accounts are connected)", "Shift budget between ad sets inside the cap"],
    ask: ["First launch of a campaign", "Raising a daily / lifetime cap", "New ad account or payment method"],
  },
  adex: {
    short: "AD", route: "/projects", ready: true,
    auto: ["Order → projects with each service's workflow", "Engine steps (audit, brief, plans) run by themselves", "Client reminders"],
    ask: ["Script + storyboard approval (your own words)", "Quotes and anything sent in a client's name", "Launches inside caps"],
  },
  cp: {
    short: "CP", route: "/m/cp", ready: false,
    auto: ["Account sync + strike / removal alerts", "Weekly coach report draft", "Case reminders"],
    ask: ["Anything sent in a client's name (client's OK)", "Coach report for done-for-you clients"],
  },
  rs: {
    short: "RS", route: "/m/rs", ready: false,
    auto: ["Render, proofs, review pack (Studio Worker on the PC)"],
    ask: ["Every creative decision (you edit with Claude)"],
  },
  tmx: {
    short: "TX", route: "/m/tmx", ready: false,
    auto: ["NSE/BSE filings → Telegram alerts", "Dummy-money sandbox tracker"],
    ask: ["Never: real orders or stock picks"],
  },
};
