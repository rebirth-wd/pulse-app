-- The Cloudflare Workers were renamed after the repos (D60), which changed the demo site's address.
-- Hand-written. Data only, additive: the new address is added beside the old one, so the enquiry form keeps
-- working from either. Touches only rows that hold the old address, so it does nothing on any other database.
UPDATE sites
  SET allowed_origins = array_append(allowed_origins, 'https://pulse-site.alexharris0079.workers.dev')
  WHERE 'https://rebirth-dummy.alexharris0079.workers.dev' = ANY (allowed_origins)
    AND NOT ('https://pulse-site.alexharris0079.workers.dev' = ANY (allowed_origins));
--> statement-breakpoint
UPDATE sites
  SET privacy_url = 'https://pulse-site.alexharris0079.workers.dev/privacy/'
  WHERE privacy_url = 'https://rebirth-dummy.alexharris0079.workers.dev/privacy/';
