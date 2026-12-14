export type LeadTemplateBindingSource =
  | 'customer_first_name'
  | 'assistant_name'
  | 'business_name'
  | 'project_title'
  | 'schedule_date'
  | 'schedule_time'
  | 'advisor_name'
  | 'advisor_whatsapp'
  | 'static';

/** Maps one WhatsApp template variable to a value source. */
export type LeadTemplateBinding = {
  readonly variable: string;
  readonly component: 'header' | 'body';
  readonly format: 'named' | 'positional';
  readonly source: LeadTemplateBindingSource;
  readonly staticValue?: string;
};
