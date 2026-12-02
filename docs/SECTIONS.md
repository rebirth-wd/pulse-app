# Website sections a business can edit in Pulse (D73)

Every section below is switched on for one website by adding its block to that site's config file
(`src/content/pulse.config.ts` in a site made from the pulse-site template). Leave a block out and the business never
sees it. Nothing here needs new dashboard code: the dashboard draws each screen from the block.

Two rules for every site:

1. **Only declare what a page reads.** A block gives the owner a screen; the website still has to show what they
   type. Declaring a section no page reads gives the owner a box that changes nothing.
2. **The website must cope with nothing published.** Until the owner publishes an entry, show the content the site
   was built with, or leave the page out.

Field types: `text`, `longtext`, `richtext` (headings, lists, bold, links, pictures), `slug` (a page address made
from the title), `date`, `number`, `price` (stored in cents), `boolean`, `select`, `image` (address and description;
upload once the image store is switched on), `url`, `phone`, `email`, `hours`. `markdown` is the older text type:
use `richtext` for anything new.

## Single values (slots)

Slots are gathered under headings the site names in `groups`.

```ts
groups: [
  { key: "business", label: "Business details" },
  { key: "words", label: "Page headings" },
  { key: "search", label: "Search engines" },
],
slots: [
  // Banner
  { key: "banner", label: "Banner message", type: "text", max: 120 },
  // Business details
  { key: "phone", label: "Phone number", type: "phone", group: "business" },
  { key: "email", label: "Email address", type: "email", group: "business" },
  { key: "address", label: "Address", type: "text", max: 160, group: "business" },
  { key: "social_facebook", label: "Facebook page", type: "url", group: "business" },
  // Hours, with public holidays and other one-off dates
  { key: "hours", label: "Opening hours", type: "hours", group: "business" },
  // Page text blocks: one slot per block, named by the site
  { key: "about_heading", label: "About: heading", type: "text", max: 90, group: "words" },
  { key: "about_lead", label: "About: opening line", type: "longtext", max: 300, group: "words" },
  { key: "about_story", label: "About: our story", type: "richtext", group: "words" },
  // Per-page SEO
  { key: "about_title", label: "About: title", type: "text", max: 70, group: "search" },
  { key: "about_description", label: "About: description", type: "longtext", max: 200, group: "search" },
],
```

## Lists (collections)

`order: "manual"` lets the owner move entries up and down; `order: "newest"` lists the newest published first.

```ts
// Blog or news
{ key: "blog", label: { one: "Blog post", many: "Blog" }, order: "newest", max: 100, fields: [
  { key: "title", label: "Title", type: "text", required: true, max: 120 },
  { key: "slug", label: "Page address", type: "slug" },
  { key: "summary", label: "Summary", type: "longtext", max: 300 },
  { key: "cover", label: "Cover picture", type: "image" },
  { key: "body", label: "Post", type: "richtext", required: true },
] },

// Services
{ key: "services", label: { one: "Service", many: "Services" }, order: "manual", max: 40, fields: [
  { key: "title", label: "Name", type: "text", required: true, max: 80 },
  { key: "slug", label: "Page address", type: "slug" },
  { key: "summary", label: "One-line summary", type: "longtext", max: 200 },
  { key: "photo", label: "Photo", type: "image" },
  { key: "price", label: "Price from", type: "price" },
  { key: "body", label: "About this service", type: "richtext" },
] },

// Team
{ key: "team", label: { one: "Team member", many: "Team" }, order: "manual", max: 30, fields: [
  { key: "name", label: "Name", type: "text", required: true, max: 80 },
  { key: "role", label: "Role", type: "text", required: true, max: 80 },
  { key: "photo", label: "Photo", type: "image" },
  { key: "bio", label: "About them", type: "longtext", max: 600 },
] },

// Testimonials
{ key: "testimonials", label: { one: "Review", many: "Reviews" }, order: "manual", max: 60, fields: [
  { key: "name", label: "Customer's name", type: "text", required: true, max: 80 },
  { key: "quote", label: "What they said", type: "longtext", required: true, max: 600 },
  { key: "rating", label: "Stars", type: "select", required: true, options: [
    { value: "5", label: "5 stars" }, { value: "4", label: "4 stars" }, { value: "3", label: "3 stars" },
  ] },
] },

// Questions and answers
{ key: "faqs", label: { one: "Question", many: "Questions and answers" }, order: "manual", max: 60, fields: [
  { key: "question", label: "Question", type: "text", required: true, max: 160 },
  { key: "answer", label: "Answer", type: "longtext", required: true, max: 1200 },
] },

// Gallery or portfolio, with an optional before photo
{ key: "gallery", label: { one: "Photo", many: "Gallery" }, order: "manual", max: 60, fields: [
  { key: "caption", label: "Caption", type: "text", required: true, max: 120 },
  { key: "after", label: "Photo", type: "image", required: true },
  { key: "before", label: "Before photo", type: "image" },
] },

// Menu or price list
{ key: "menu", label: { one: "Menu item", many: "Menu" }, order: "manual", max: 200, fields: [
  { key: "name", label: "Name", type: "text", required: true, max: 80 },
  { key: "section", label: "Section", type: "select", required: true, options: [
    { value: "mains", label: "Mains" }, { value: "drinks", label: "Drinks" },
  ] },
  { key: "description", label: "Description", type: "longtext", max: 300 },
  { key: "price", label: "Price", type: "price", required: true },
  { key: "available", label: "Available now", type: "boolean" },
] },

// Specials and offers
{ key: "specials", label: { one: "Special", many: "Specials" }, order: "manual", max: 20, fields: [
  { key: "title", label: "Title", type: "text", required: true, max: 80 },
  { key: "details", label: "Details", type: "longtext", max: 400 },
  { key: "price", label: "Price", type: "price" },
  { key: "ends", label: "Last day", type: "date" },
] },

// Events
{ key: "events", label: { one: "Event", many: "Events" }, order: "manual", max: 60, fields: [
  { key: "title", label: "Title", type: "text", required: true, max: 120 },
  { key: "date", label: "Date", type: "date", required: true },
  { key: "time", label: "Time", type: "text", max: 40, help: "Like 6 pm to 9 pm." },
  { key: "place", label: "Where", type: "text", max: 120 },
  { key: "details", label: "Details", type: "richtext" },
  { key: "link", label: "Booking link", type: "url" },
] },

// Jobs
{ key: "jobs", label: { one: "Job", many: "Jobs" }, order: "newest", max: 30, fields: [
  { key: "title", label: "Job title", type: "text", required: true, max: 120 },
  { key: "slug", label: "Page address", type: "slug" },
  { key: "type", label: "Hours", type: "select", options: [
    { value: "full", label: "Full time" }, { value: "part", label: "Part time" }, { value: "casual", label: "Casual" },
  ] },
  { key: "closes", label: "Applications close", type: "date" },
  { key: "body", label: "About the job", type: "richtext", required: true },
] },

// Downloads
{ key: "downloads", label: { one: "Download", many: "Downloads" }, order: "manual", max: 60, fields: [
  { key: "title", label: "Name", type: "text", required: true, max: 120 },
  { key: "link", label: "File's web address", type: "url", required: true, help: "The full address of the file, starting with https://" },
  { key: "note", label: "What it is", type: "longtext", max: 200 },
] },
```

## What a website must do with dated things

Pulse keeps what the owner typed until they remove it. A website decides what a date means: leave out a special
opening date, an event or a special that ended before the day the site is built, and a job whose closing date has
passed. The site rebuilds when the owner's content changes, and on every deploy.

## Limits

24 collections and 120 slots per site, 30 fields per collection, 200 entries per collection, 40,000 characters in a
`richtext` field, 40 special dates in an `hours` field.

## Not here: add-ons

A shop with a cart, property listings and a members area need their own tables and screens. They are add-ons
(`.claude/rules/site-config.md`, "Add-ons"), built once when a client needs one and switched on per site.

## Downloads and uploaded files

A download is a link for now: the owner pastes the file's address. Uploading a PDF into Pulse waits on the same
image store as picture uploads (`CONTENT_BUCKET`), which is not switched on yet.
