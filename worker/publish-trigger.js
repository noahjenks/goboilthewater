// Starts the "Publish approved blog posts" GitHub workflow on time, every weekday morning.
// GitHub's own scheduled runs are best-effort and have started hours late or not at all.
// A Cloudflare Cron Trigger is on time, so it asks GitHub to run the workflow.
//
// Setup (Cloudflare dashboard): Workers & Pages > Create > Worker, name it gbtw-publish-trigger, paste this in, Deploy.
//   Settings > Variables and Secrets: secret GITHUB_TOKEN = a fine-grained GitHub token for noahjenks/goboilthewater
//   with Repository permission "Actions: Read and write" (nothing else).
//   Settings > Trigger Events > Cron Triggers: add  "15 12 * * 1-5"  and  "45 12 * * 1-5"  and  "15 13 * * 1-5"
//   (12:15 UTC = 6:15 AM Central in winter; 11:15 AM UTC in summer when Central is on daylight time, so use 11:15 then).
// The workflow only publishes posts that Noah approved and that are dated today or earlier, so extra runs are harmless.
export default {
  async scheduled(event, env, ctx) {
    const res = await fetch("https://api.github.com/repos/noahjenks/goboilthewater/actions/workflows/publish-blog.yml/dispatches", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "gbtw-publish-trigger",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ ref: "main" }),
    });
    if (res.status !== 204) throw new Error(`GitHub answered ${res.status}: ${await res.text()}`);
  },
};
