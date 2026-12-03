// What the VibeCraft website stores: content types, their fields, and validation.
// The admin dashboard builds its forms from TYPES / SETTINGS_FIELDS (sent by the API),
// so adding a field here adds it to the dashboard too.

const CATEGORIES = {
  post: [
    "Brand Collaboration", "Event Announcement", "Sponsorship Call", "Model Casting",
    "Influencer Opportunities", "Celebrity / Artist Opportunities", "Industry Updates", "Networking & Partnerships",
  ],
  opportunity: [
    "Brand Partnerships", "Model Casting", "Pageant Registrations", "Sponsorship Opportunities",
    "Event Collaborations", "Influencer Partnerships", "Artist & Celebrity Opportunities", "Volunteer Opportunities",
  ],
  project: [
    "Fashion Shows", "Beauty Pageants", "Corporate Events", "Brand Launches",
    "Celebrity Events", "Entertainment Shows", "Luxury Celebrations", "Special Collaborations",
  ],
  brand: [
    "Fashion Brands", "Lifestyle Brands", "Beauty Brands", "Hospitality Brands",
    "Event Agencies", "Production Houses", "Sponsors", "Media Partners",
  ],
  collab: [
    "Title Sponsor", "Associate Sponsor", "Event Partner", "Fashion Partner",
    "Beauty Partner", "Media Partner", "Hospitality Partner", "Talent Partner",
  ],
};

const DEFAULT_GALLERY_CATEGORIES = ["Events", "Fashion", "Pageants", "Modelling", "Backstage", "Brand Collaborations"];

const TYPES = {
  post: {
    label: "Industry Wall",
    singular: "Post",
    pinnable: true,
    fields: [
      { key: "category", label: "Category", type: "select", options: CATEGORIES.post, required: true },
      { key: "title", label: "Title", type: "text", max: 120, required: true },
      { key: "description", label: "Description", type: "textarea", max: 3000, required: true },
      { key: "image", label: "Post image", type: "image" },
      { key: "location", label: "Location", type: "text", max: 120 },
      { key: "eventDate", label: "Event date", type: "date" },
      { key: "contact", label: "Contact details", type: "text", max: 200, help: "Phone, email or handle. Empty = your main contact details." },
      { key: "link", label: "Application / registration link", type: "url" },
      { key: "ctaLabel", label: "Button text", type: "text", max: 40, help: "e.g. Apply / Express Interest. Empty = “Express Interest”." },
    ],
  },
  opportunity: {
    label: "Opportunities",
    singular: "Opportunity",
    pinnable: true,
    fields: [
      { key: "category", label: "Category", type: "select", options: CATEGORIES.opportunity, required: true },
      { key: "title", label: "Opportunity title", type: "text", max: 120, required: true },
      { key: "description", label: "Description", type: "textarea", max: 3000, required: true },
      { key: "requirements", label: "Eligibility / requirements", type: "textarea", max: 2000 },
      { key: "location", label: "Location", type: "text", max: 120 },
      { key: "deadline", label: "Application deadline", type: "date", help: "Status is worked out from this date: Closing Soon in the last 7 days, Closed after it." },
      { key: "contact", label: "Contact information", type: "text", max: 200 },
      { key: "link", label: "Application link (optional)", type: "url", help: "Empty = visitors fill in the Apply form here." },
      { key: "closed", label: "Mark as closed now", type: "checkbox" },
    ],
  },
  project: {
    label: "Projects",
    singular: "Project",
    pinnable: true,
    fields: [
      { key: "title", label: "Project title", type: "text", max: 120, required: true },
      { key: "category", label: "Event category", type: "select", options: CATEGORIES.project, required: true },
      { key: "date", label: "Event date", type: "date" },
      { key: "location", label: "Location", type: "text", max: 120 },
      { key: "description", label: "Project description", type: "textarea", max: 4000, required: true },
      { key: "role", label: "My role", type: "text", max: 120 },
      { key: "partners", label: "Brand / partner names", type: "text", max: 300, help: "Only list partners who actually worked on this project." },
      { key: "image", label: "Cover image", type: "image" },
      { key: "images", label: "Gallery images", type: "images" },
      { key: "sample", label: "Sample entry (shows a “Sample” tag)", type: "checkbox" },
    ],
  },
  experience: {
    label: "Experience",
    singular: "Experience",
    pinnable: false,
    fields: [
      { key: "organization", label: "Organization name", type: "text", max: 120, required: true },
      { key: "role", label: "Job title / role", type: "text", max: 120, required: true },
      { key: "duration", label: "Duration", type: "text", max: 60, help: "e.g. 2022 – Present" },
      { key: "eventName", label: "Event name", type: "text", max: 120 },
      { key: "description", label: "Description", type: "textarea", max: 2000 },
      { key: "image", label: "Event photograph", type: "image" },
      { key: "sample", label: "Sample entry (shows a “Sample” tag)", type: "checkbox" },
    ],
  },
  brand: {
    label: "Brand Associations",
    singular: "Brand",
    pinnable: false,
    fields: [
      { key: "category", label: "Category", type: "select", options: CATEGORIES.brand, required: true },
      { key: "name", label: "Brand name", type: "text", max: 80, required: true },
      { key: "logo", label: "Logo", type: "image" },
      { key: "website", label: "Website", type: "url" },
      { key: "confirmed", label: "Confirmed association: show on the public website", type: "checkbox", help: "Unticked brands stay hidden from visitors." },
    ],
  },
  gallery: {
    label: "Gallery",
    singular: "Photo",
    pinnable: false,
    fields: [
      { key: "image", label: "Photo", type: "image", required: true },
      { key: "category", label: "Category", type: "select", options: "galleryCategories", required: true },
      { key: "caption", label: "Caption", type: "text", max: 160 },
    ],
  },
};

const SETTINGS_FIELDS = [
  { key: "name", label: "Your name", type: "text", max: 60, required: true },
  { key: "role", label: "Title", type: "text", max: 80, required: true },
  { key: "tagline", label: "Tagline", type: "text", max: 120 },
  { key: "heroDescription", label: "Hero description", type: "textarea", max: 400 },
  { key: "heroImage", label: "Hero image", type: "image" },
  { key: "profileImage", label: "Profile photo", type: "image" },
  { key: "aboutIntro", label: "About: introduction", type: "textarea", max: 2000 },
  { key: "journey", label: "About: professional journey", type: "textarea", max: 2000 },
  { key: "brandStatement", label: "About: personal brand statement", type: "textarea", max: 400 },
  { key: "email", label: "Email address", type: "email" },
  { key: "whatsapp", label: "WhatsApp number", type: "text", max: 20, help: "With country code, e.g. +91 98765 43210" },
  { key: "instagram", label: "Instagram profile URL", type: "url" },
  { key: "linkedin", label: "LinkedIn profile URL", type: "url" },
  { key: "location", label: "Location", type: "text", max: 120 },
  { key: "galleryCategories", label: "Gallery categories", type: "list", max: 40, help: "One per line." },
];

const DEFAULT_SETTINGS = {
  name: "Your Name",
  role: "Founder of VibeCraft Events",
  tagline: "Creating Experiences. Connecting People. Building Possibilities.",
  heroDescription:
    "Passionate about bringing people, brands and creative ideas together through events, fashion, pageantry and meaningful collaborations.",
  heroImage: "",
  profileImage: "",
  aboutIntro:
    "Hello, I'm Your Name, Founder of VibeCraft Events.\n\nI believe every successful event begins with a great idea and becomes extraordinary through the people, creativity and partnerships behind it.",
  journey:
    "My passion lies in creating memorable experiences, building industry relationships and connecting brands with talented individuals.\n\nFrom fashion shows and beauty pageants to brand collaborations and special events, I aim to create platforms where creativity meets opportunity.",
  brandStatement: "Where creativity meets opportunity.",
  email: "",
  whatsapp: "",
  instagram: "",
  linkedin: "",
  location: "India",
  galleryCategories: DEFAULT_GALLERY_CATEGORIES,
};

const ENQUIRY_KINDS = {
  collab: "Collaboration enquiry",
  contact: "Contact message",
  interest: "Interest / application",
};

/* ================= Validation ================= */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MEDIA_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PHONE_RE = /^[+\d][\d\s()-]{5,19}$/;

const str = (v) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim());

function validDate(v) {
  if (!DATE_RE.test(v)) return false;
  const d = new Date(v + "T00:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === v;
}

function validUrl(v) {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

// Returns { data } or { error }. Unknown keys are dropped.
function validate(fields, input, ctx = {}) {
  const data = {};
  input = input && typeof input === "object" ? input : {};
  for (const f of fields) {
    const raw = input[f.key];
    let v;
    switch (f.type) {
      case "checkbox":
        v = raw === true || raw === "true" || raw === "on";
        break;
      case "images":
        v = (Array.isArray(raw) ? raw : []).map(str).filter((id) => MEDIA_RE.test(id)).slice(0, 30);
        break;
      case "list":
        v = (Array.isArray(raw) ? raw : str(raw).split("\n")).map(str).filter(Boolean).map((s) => s.slice(0, f.max || 60));
        v = [...new Set(v)].slice(0, 30);
        break;
      default:
        v = str(raw);
    }

    const empty = v === "" || (Array.isArray(v) && !v.length);
    if (f.required && (empty || v === false)) return { error: `${f.label} is required` };
    if (!empty) {
      if (f.max && typeof v === "string" && v.length > f.max) return { error: `${f.label} is too long (max ${f.max})` };
      if (f.type === "textarea" && v.length > (f.max || 4000)) return { error: `${f.label} is too long` };
      if (f.type === "text" && !f.max && v.length > 200) return { error: `${f.label} is too long` };
      if (f.type === "date" && !validDate(v)) return { error: `${f.label} is not a valid date` };
      if (f.type === "url" && (v.length > 500 || !validUrl(v))) return { error: `${f.label} must be a full link starting with https://` };
      if (f.type === "email" && (v.length > 120 || !EMAIL_RE.test(v))) return { error: `${f.label} is not a valid email` };
      if (f.type === "image" && !MEDIA_RE.test(v)) return { error: `${f.label}: upload the image again` };
      if (f.type === "select") {
        const options = typeof f.options === "string" ? ctx[f.options] || [] : f.options;
        if (!options.includes(v)) return { error: `${f.label}: pick one of the options` };
      }
    }
    data[f.key] = v;
  }
  return { data };
}

// Visitor forms (collaboration, contact, interest)
function validateEnquiry(kind, input) {
  if (!ENQUIRY_KINDS[kind]) return { error: "Unknown form" };
  const fields = [
    { key: "name", label: "Name", type: "text", max: 80, required: true },
    { key: "email", label: "Email", type: "email", required: true },
    { key: "phone", label: "Phone number", type: "text", max: 20 },
    { key: "message", label: "Message", type: "textarea", max: 2000, required: kind !== "interest" },
  ];
  if (kind === "collab") {
    fields.splice(1, 0, { key: "company", label: "Brand / company name", type: "text", max: 120 });
    fields.push({ key: "collabType", label: "Collaboration type", type: "select", options: CATEGORIES.collab, required: true });
  }
  const res = validate(fields, input);
  if (res.error) return res;
  if (res.data.phone && !PHONE_RE.test(res.data.phone)) return { error: "Phone number looks wrong" };
  if (res.data.message && res.data.message.length < 2 && kind !== "interest") return { error: "Message is too short" };
  return res;
}

module.exports = {
  CATEGORIES,
  TYPES,
  SETTINGS_FIELDS,
  DEFAULT_SETTINGS,
  ENQUIRY_KINDS,
  MEDIA_RE,
  validate,
  validateEnquiry,
};
