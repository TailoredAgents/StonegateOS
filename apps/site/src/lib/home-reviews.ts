// Existing customer quotes from the original homepage. Keep their wording intact.
export const HOME_REVIEWS = {
  ashlyn: {
    quote:
      "The two guys who helped me were great! Very polite and eager to help. I inquired yesterday and the process is already over - everything was incredibly easy.",
    excerpt:
      "The two guys who helped me were great! Very polite and eager to help.",
    name: "Ashlyn Hickmon",
    location: "Google Review",
  },
  sharon: {
    quote:
      "Removed garage contents. On time and professional. Would use their services again!",
    name: "Sharon Martin",
    location: "Google Review",
  },
  debbie: {
    quote: "The guys were great! Very professional and helpful!",
    name: "Debbie McCaulley",
    location: "Google Review",
  },
} as const;

export const HOME_TESTIMONIALS = Object.values(HOME_REVIEWS);
