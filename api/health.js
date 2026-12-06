// Tells the browser whether live calls can work here. Live calls need a model backend:
// the local Claude Code CLI (not available on Vercel) or LLM_BACKEND=api with ANTHROPIC_API_KEY.
export default function handler(req, res) {
  const backend = process.env.LLM_BACKEND || "cli";
  const live = backend === "api" ? !!process.env.ANTHROPIC_API_KEY : !process.env.VERCEL;
  res.status(200).json({ live });
}
