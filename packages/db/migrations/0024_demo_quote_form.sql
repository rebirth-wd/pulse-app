-- Hand-written, data only: the demo site's form stops asking the customer to guess a budget and stops showing a
-- price range (D66). A visitor now either asks for a quote or orders a listed item at its fixed price.
-- Touches only the demo's own form. `required` may still name "budget": a question with nothing to choose from
-- is never asked or enforced. Budgets and price ranges can be put back in Settings at any time.
UPDATE sites
  SET form_config = jsonb_set(
    form_config || '{"budgets": []}'::jsonb,
    '{projects}',
    (SELECT coalesce(jsonb_agg(p - 'priceMin' - 'priceMax'), '[]'::jsonb) FROM jsonb_array_elements(sites.form_config -> 'projects') AS p)
  )
  WHERE id IN (SELECT site_id FROM site_keys WHERE key = 'pk_calder_vale_demo');
