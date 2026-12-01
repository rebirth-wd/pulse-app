---
"@rebirth-wd/shared": minor
"@rebirth-wd/pulse-widget": minor
---

The enquiry form keeps sellers out (D63). A business can make budget, timing, suburb and phone compulsory (`form.required`). The first question has a "Not a customer? I'm offering a product or service" link (`form.salesGate`, on by default): what it sends is stored with the new enquiry status `sales`, shown under "Sales pitches" and never alerted or counted. The widget sends `elapsedMs`; the API discards anything sent within 3 seconds. New zod-free exports: `isRequired`, `salesGateOn`, `REQUIRABLE_FIELDS`, `SALES_PROJECT`, `MIN_FILL_MS`. All additive.
