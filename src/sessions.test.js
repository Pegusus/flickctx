const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "flickctx-sessions-"));
process.env.HOME = TMP;
process.env.USERPROFILE = TMP;
process.env.CLAUDE_CONFIG_DIR = path.join(TMP, ".claude");
process.env.XDG_DATA_HOME = path.join(TMP, "share");

delete require.cache[require.resolve("./context")];
delete require.cache[require.resolve("./sessions")];
const {
  listClaudeSessions,
  buildMarkPrompt,
  listAgentSessions,
  listOpenCodeSessionsFromDb,
  loadSessionHistory,
  loadClaudeSessionHistory,
} = require("./sessions");

const projectDir = path.join(TMP, ".claude", "projects", "-Users-demo-app");
fs.mkdirSync(projectDir, { recursive: true });
const sessionFile = path.join(projectDir, "abc123def.jsonl");
fs.writeFileSync(
  sessionFile,
  [
    JSON.stringify({
      type: "summary",
      summary: "Fix payments timeout",
      sessionId: "abc123def",
    }),
    JSON.stringify({
      type: "user",
      sessionId: "abc123def",
      cwd: "/Users/demo/app",
      message: { content: "why are payments failing?" },
    }),
  ].join("\n") + "\n"
);

// Nested transcript (newer Claude layouts)
const nestedDir = path.join(projectDir, "sub");
fs.mkdirSync(nestedDir, { recursive: true });
fs.writeFileSync(
  path.join(nestedDir, "nested999.jsonl"),
  JSON.stringify({
    type: "user",
    sessionId: "nested999",
    cwd: "/Users/demo/nested",
    message: { content: "nested session question" },
  }) + "\n"
);

// Prefer Claude’s own custom-title / ai-title over first-message text
const namedFile = path.join(projectDir, "named-session.jsonl");
fs.writeFileSync(
  namedFile,
  [
    JSON.stringify({
      type: "user",
      sessionId: "named-session",
      cwd: "/Users/demo/app",
      message: {
        content:
          "<local-command-caveat>The command below was run directly…",
      },
    }),
    JSON.stringify({
      type: "ai-title",
      sessionId: "named-session",
      aiTitle: "Payments timeout debug",
    }),
    JSON.stringify({
      type: "custom-title",
      sessionId: "named-session",
      customTitle: "Checkout incidents",
    }),
  ].join("\n") + "\n"
);

const sessions = listClaudeSessions(10);
assert.ok(sessions.length >= 3);
assert.ok(sessions.some((s) => s.id === "abc123def"));
assert.ok(sessions.some((s) => s.id === "nested999"));
assert.match(
  sessions.find((s) => s.id === "abc123def").title,
  /payments/i
);
const named = sessions.find((s) => s.id === "named-session");
assert.ok(named);
assert.strictEqual(named.title, "Checkout incidents");

const prompt = buildMarkPrompt("what is this?", "/tmp/mark.png");
assert.match(prompt, /\/tmp\/mark\.png/);

// Session history from Claude jsonl
fs.appendFileSync(
  sessionFile,
  [
    JSON.stringify({
      type: "assistant",
      sessionId: "abc123def",
      message: {
        content: [
          { type: "thinking", thinking: "check logs" },
          { type: "text", text: "Payments fail when checkout times out." },
        ],
      },
    }),
  ].join("\n") + "\n"
);
delete require.cache[require.resolve("./sessions")];
const sessionsReloaded = require("./sessions");
const hist = sessionsReloaded.loadClaudeSessionHistory({
  provider: "claude",
  id: "abc123def",
  sessionFile,
});
assert.ok(hist.some((m) => m.role === "user" && /payments failing/i.test(m.text)));
assert.ok(
  hist.some(
    (m) =>
      m.role === "assistant" &&
      /checkout times out/i.test(m.text) &&
      /check logs/i.test(m.reasoning)
  )
);
const flick = sessionsReloaded.loadSessionHistory({ provider: "flickctx", id: "x" });
assert.deepStrictEqual(flick.messages, []);
const newSess = sessionsReloaded.loadSessionHistory({
  provider: "claude",
  id: "new",
  isNew: true,
});
assert.deepStrictEqual(newSess.messages, []);
assert.strictEqual(newSess.hasMore, false);
assert.strictEqual(newSess.total, 0);

// Session history pagination (newest page first; before loads older)
{
  const paginateFile = path.join(projectDir, "paginate-turns.jsonl");
  const paginateLines = [
    JSON.stringify({
      type: "summary",
      summary: "Paginate test",
      sessionId: "paginate-turns",
    }),
  ];
  for (let i = 0; i < 20; i++) {
    paginateLines.push(
      JSON.stringify({
        type: "user",
        sessionId: "paginate-turns",
        message: { content: `history-msg-${i}` },
      })
    );
  }
  fs.writeFileSync(paginateFile, paginateLines.join("\n") + "\n");
  delete require.cache[require.resolve("./sessions")];
  const paginate = require("./sessions").loadSessionHistory(
    {
      provider: "claude",
      id: "paginate-turns",
      sessionFile: paginateFile,
    },
    { limit: 12 }
  );
  assert.strictEqual(paginate.total, 20);
  assert.strictEqual(paginate.messages.length, 12);
  assert.ok(paginate.hasMore);
  assert.strictEqual(paginate.nextBefore, 8);
  assert.strictEqual(
    paginate.messages[paginate.messages.length - 1].text,
    "history-msg-19"
  );
  const older = require("./sessions").loadSessionHistory(
    {
      provider: "claude",
      id: "paginate-turns",
      sessionFile: paginateFile,
    },
    { limit: 12, before: paginate.nextBefore }
  );
  assert.strictEqual(older.messages.length, 8);
  assert.strictEqual(older.hasMore, false);
  assert.strictEqual(older.messages[0].text, "history-msg-0");
  assert.strictEqual(older.messages[older.messages.length - 1].text, "history-msg-7");
}

// Full-length text, large transcripts (newest at the tail), merged assistant steps
{
  const bigFile = path.join(projectDir, "big-session.jsonl");
  const longText = `${"Line one of a long answer. ".repeat(30)}\n\n- bullet a\n- bullet b\n\n\`\`\`js\nconst x = 1;\n\`\`\``;
  const filler = "x".repeat(4000);
  const lines = [];
  for (let i = 0; i < 700; i++) {
    lines.push(
      JSON.stringify({
        type: "user",
        sessionId: "big-session",
        message: { content: `old-question-${i} ${filler}` },
      })
    );
  }
  lines.push(
    JSON.stringify({
      type: "user",
      sessionId: "big-session",
      message: { content: "LATEST question about checkout" },
    }),
    JSON.stringify({
      type: "user",
      sessionId: "big-session",
      isSidechain: true,
      message: { content: "sidechain noise" },
    }),
    JSON.stringify({
      type: "user",
      sessionId: "big-session",
      message: { content: [{ type: "tool_result", content: "tool output" }] },
    }),
    JSON.stringify({
      type: "assistant",
      sessionId: "big-session",
      message: { content: [{ type: "text", text: "First part." }, { type: "tool_use", name: "Read" }] },
    }),
    JSON.stringify({
      type: "assistant",
      sessionId: "big-session",
      message: { content: [{ type: "text", text: longText }] },
    })
  );
  fs.writeFileSync(bigFile, lines.join("\n") + "\n");
  assert.ok(fs.statSync(bigFile).size > 2_600_000);
  delete require.cache[require.resolve("./sessions")];
  const page = require("./sessions").loadSessionHistory(
    { provider: "claude", id: "big-session", sessionFile: bigFile },
    { limit: 12 }
  );
  const last = page.messages[page.messages.length - 1];
  assert.strictEqual(last.role, "assistant");
  assert.ok(last.text.includes("First part."), "assistant steps merged");
  assert.ok(last.text.includes("const x = 1;"), "full text with code kept");
  assert.ok(last.text.includes("\n- bullet a"), "newlines preserved");
  assert.ok(last.text.length > 600, "not truncated to a title");
  assert.ok(
    page.messages.some((m) => m.text === "LATEST question about checkout"),
    "tail of big transcript is loaded"
  );
  assert.ok(!page.messages.some((m) => /sidechain noise|tool output/.test(m.text)));
  assert.ok(page.hasMore);
}

const listed = listAgentSessions({ limit: 10 });
assert.ok(listed.sessions.some((s) => s.id === "abc123def"));
assert.ok(listed.byProvider.claude.some((s) => s.id === "abc123def"));
assert.strictEqual(listed.counts.claude, listed.byProvider.claude.length);

// OpenCode v2 DB (session_v2) — use sqlite3 when available
const ocDir = path.join(TMP, "share", "opencode");
fs.mkdirSync(ocDir, { recursive: true });
const dbPath = path.join(ocDir, "opencode.db");
process.env.OPENCODE_DB = dbPath;

let sqlite3 = "";
try {
  sqlite3 = execFileSync("which", ["sqlite3"], { encoding: "utf8" }).trim();
} catch {
  sqlite3 = "";
}

if (sqlite3) {
  execFileSync(sqlite3, [
    dbPath,
    `CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY,
      title TEXT,
      directory TEXT,
      parent_id TEXT,
      time_updated INTEGER,
      time_archived INTEGER
    );
    INSERT INTO session_v2 VALUES
      ('ses_old','Old chat','/Users/demo/old',NULL,1000,NULL),
      ('ses_new','New chat','/Users/demo/new',NULL,9000,NULL),
      ('ses_child','Child','/Users/demo/new','ses_new',8000,NULL),
      ('ses_arch','Archived','/Users/demo/x',NULL,9500,1);`,
  ]);

  delete require.cache[require.resolve("./sessions")];
  const { listOpenCodeSessionsFromDb: listOcDb, listAgentSessions: listAll } =
    require("./sessions");
  const oc = listOcDb(10);
  assert.ok(oc.some((s) => s.id === "ses_new"));
  assert.ok(oc.some((s) => s.id === "ses_old"));
  assert.ok(!oc.some((s) => s.id === "ses_child"), "child sessions excluded");
  assert.ok(!oc.some((s) => s.id === "ses_arch"), "archived excluded");
  assert.strictEqual(oc[0].id, "ses_new");

  // Many Claude sessions must not hide OpenCode in byProvider
  for (let i = 0; i < 25; i++) {
    fs.writeFileSync(
      path.join(projectDir, `extra${i}.jsonl`),
      JSON.stringify({
        type: "user",
        sessionId: `extra${i}`,
        cwd: "/Users/demo/app",
        message: { content: `extra ${i}` },
      }) + "\n"
    );
  }
  delete require.cache[require.resolve("./sessions")];
  const listed2 = require("./sessions").listAgentSessions({ limit: 10 });
  assert.ok(
    listed2.byProvider.opencode.some((s) => s.id === "ses_new"),
    "OpenCode sessions stay visible beside many Claude chats"
  );
  assert.ok(listed2.counts.opencode >= 1);

  // OpenCode message/part history
  execFileSync(sqlite3, [
    dbPath,
    `CREATE TABLE message (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      time_created INTEGER,
      time_updated INTEGER,
      data TEXT NOT NULL
    );
    CREATE TABLE part (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      time_created INTEGER,
      time_updated INTEGER,
      data TEXT NOT NULL
    );
    INSERT INTO message VALUES
      ('msg_u','ses_hist',1000,1000,'{"role":"user"}'),
      ('msg_a','ses_hist',2000,2000,'{"role":"assistant"}');
    INSERT INTO part VALUES
      ('p1','msg_u','ses_hist',1000,1000,'{"type":"text","text":"hello from opencode"}'),
      ('p2','msg_a','ses_hist',2000,2000,'{"type":"text","text":"reply from opencode"}');`,
  ]);
  delete require.cache[require.resolve("./sessions")];
  const ocHist = require("./sessions").loadSessionHistory({
    provider: "opencode",
    id: "ses_hist",
  });
  assert.ok(
    ocHist.messages.some(
      (m) => m.role === "user" && /hello from opencode/i.test(m.text)
    )
  );
  assert.ok(
    ocHist.messages.some(
      (m) => m.role === "assistant" && /reply from opencode/i.test(m.text)
    )
  );
} else {
  console.log("sessions.test.js: sqlite3 missing — skipped OpenCode DB checks");
}

// OpenCode storage JSON tree fallback
const storageMsg = path.join(
  TMP,
  "share",
  "opencode",
  "storage",
  "message",
  "msg-fallback.json"
);
fs.mkdirSync(path.dirname(storageMsg), { recursive: true });
fs.writeFileSync(
  storageMsg,
  JSON.stringify({
    sessionID: "ses_storage",
    role: "user",
    parts: [{ type: "text", text: "storage tree question" }],
  })
);
delete require.cache[require.resolve("./sessions")];
const storageHist = require("./sessions").loadSessionHistory({
  provider: "opencode",
  id: "ses_storage",
});
assert.ok(
  storageHist.messages.some(
    (m) => m.role === "user" && /storage tree question/i.test(m.text)
  )
);

// Stream passthrough parsers
{
  delete require.cache[require.resolve("./sessions")];
  const {
    consumeClaudeStreamLine,
    consumeOpenCodeStreamLine,
  } = require("./sessions");

  const claudeState = {
    text: "",
    reasoning: "",
    finalText: "",
    sawStreamText: false,
    error: "",
  };
  const claudeProgress = [];
  consumeClaudeStreamLine(
    JSON.stringify({
      type: "stream_event",
      event: {
        type: "content_block_delta",
        delta: { type: "thinking_delta", thinking: "step one" },
      },
    }),
    claudeState,
    (p) => claudeProgress.push(p)
  );
  consumeClaudeStreamLine(
    JSON.stringify({
      type: "stream_event",
      event: {
        type: "content_block_delta",
        delta: { type: "text_delta", text: "Hello" },
      },
    }),
    claudeState,
    (p) => claudeProgress.push(p)
  );
  consumeClaudeStreamLine(
    JSON.stringify({ type: "result", result: "Hello world" }),
    claudeState,
    () => {}
  );
  assert.strictEqual(claudeState.reasoning, "step one");
  assert.strictEqual(claudeState.text, "Hello");
  assert.strictEqual(claudeState.finalText, "Hello world");
  assert.ok(claudeProgress.some((p) => p.kind === "reasoning"));
  assert.ok(claudeProgress.some((p) => p.kind === "text"));

  const ocState = {
    text: "",
    textParts: [],
    reasoning: "",
    reasoningParts: [],
    error: "",
  };
  const ocProgress = [];
  consumeOpenCodeStreamLine(
    JSON.stringify({ type: "reasoning", part: { text: "plan A" } }),
    ocState,
    (p) => ocProgress.push(p)
  );
  consumeOpenCodeStreamLine(
    JSON.stringify({
      type: "tool_use",
      part: { tool: "read", state: { title: "README.md" } },
    }),
    ocState,
    (p) => ocProgress.push(p)
  );
  consumeOpenCodeStreamLine(
    JSON.stringify({ type: "text", part: { text: "Done." } }),
    ocState,
    (p) => ocProgress.push(p)
  );
  assert.strictEqual(ocState.reasoning, "plan A");
  assert.strictEqual(ocState.text, "Done.");
  assert.ok(ocProgress.some((p) => p.kind === "tool" && /read/i.test(p.status)));

  const { isNewAgentSession } = require("./sessions");
  assert.strictEqual(isNewAgentSession({ provider: "claude", id: "new", isNew: true }), true);
  assert.strictEqual(isNewAgentSession({ provider: "claude", id: "abc" }), false);
}

console.log("sessions.test.js: ok");
