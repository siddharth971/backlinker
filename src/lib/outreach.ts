export interface OutreachContext {
  sourceUrl: string;
  sourceDomain: string;
  targetUrl: string;
  projectDomain: string;
  foundAnchor?: string | null;
  expectedAnchor?: string | null;
  relType?: string | null;
  sourceHttpStatus?: number | null;
  targetHttpStatus?: number | null;
  finalTargetUrl?: string | null;
  suggestedRedirectTarget?: string | null;
}

export function buildOutreachTemplates(
  status: string,
  ctx: OutreachContext
): { subject: string | null; draft: string | null } {
  const anchorLabel = ctx.foundAnchor || ctx.expectedAnchor || ctx.projectDomain;

  switch (status) {
    case "LINK_REMOVED":
      return {
        subject: `Quick question about your link on ${ctx.sourceDomain}`,
        draft: `Hi there,

I noticed you previously referenced our resource (${ctx.targetUrl}) in your article on ${ctx.sourceUrl}, and it looks like the link was recently removed during an update.

If it was unintentional—or if you need an updated summary/source for "${anchorLabel}"—here is the direct live link for convenience:
${ctx.targetUrl}

Thanks for considering it!
Best,
[Your Name]`,
      };

    case "NOFOLLOW_ONLY":
      return {
        subject: `Quick note on the ${anchorLabel} link in your ${ctx.sourceDomain} post`,
        draft: `Hi there,

Thanks so much for referencing our page (${ctx.targetUrl}) in your article:
${ctx.sourceUrl}

I noticed the link currently carries a "${ctx.relType || "nofollow"}" attribute. Since it's an editorial reference rather than a paid placement, if your editorial policy allows standard links for cited resources, we'd really appreciate removing the nofollow tag.

Either way, appreciate the mention!
Best,
[Your Name]`,
      };

    case "REDIRECTED":
      return {
        subject: `Updated URL for your ${ctx.sourceDomain} reference`,
        draft: `Hi there,

Thanks for linking to us from ${ctx.sourceUrl}!

We recently updated our URL structure, so your link currently points to:
${ctx.targetUrl}

and redirects to:
${ctx.finalTargetUrl ?? ctx.targetUrl}

Whenever you next update that post, swapping it to the direct URL avoids the redirect hop for your readers.

Best,
[Your Name]`,
      };

    case "BROKEN_TARGET":
      return {
        subject: `Fixing a broken link on ${ctx.sourceDomain}`,
        draft: `Hi there,

First, you don't have to change anything on your end if we set up a redirect—we're adding a 301 redirect from ${ctx.targetUrl} to ${ctx.suggestedRedirectTarget ?? `https://${ctx.projectDomain}/`} right away.

However, if you'd prefer to link directly to the updated page on ${ctx.sourceUrl}, here is the fresh URL:
${ctx.suggestedRedirectTarget ?? `https://${ctx.projectDomain}/`}

Thanks for linking to us!
Best,
[Your Name]`,
      };

    default:
      return { subject: null, draft: null };
  }
}
