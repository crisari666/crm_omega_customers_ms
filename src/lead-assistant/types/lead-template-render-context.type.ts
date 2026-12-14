/** Values available to template bindings. */
export type LeadTemplateRenderContext = {
  readonly firstName?: string;
  readonly assistantName: string;
  readonly businessName: string;
  readonly projectTitle?: string;
  /** Booked call day, e.g. "viernes 11 de diciembre". */
  readonly scheduleDate?: string;
  /** Booked call time, e.g. "9:00 a. m.". */
  readonly scheduleTime?: string;
  readonly advisorName?: string;
  /** Advisor WhatsApp number (digits). */
  readonly advisorWhatsapp?: string;
};
