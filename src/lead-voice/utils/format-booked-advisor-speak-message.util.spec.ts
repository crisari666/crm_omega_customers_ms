import {
  formatAdvisorDisplayName,
  formatBookedAdvisorSpeakMessage,
} from './format-booked-advisor-speak-message.util';

describe('formatBookedAdvisorSpeakMessage', () => {
  it('includes the advisor name in the spoken success line', () => {
    expect(formatBookedAdvisorSpeakMessage('Juan Pérez')).toBe(
      'Di exactamente: Listo, ya quedó agendada. Te llamará el asesor Juan Pérez. ¡Que tengas un buen día!',
    );
  });

  it('falls back to un asesor when name is missing', () => {
    expect(formatBookedAdvisorSpeakMessage()).toBe(
      'Di exactamente: Listo, ya quedó agendada. Te llamará un asesor. ¡Que tengas un buen día!',
    );
  });
});

describe('formatAdvisorDisplayName', () => {
  it('joins name and lastName', () => {
    expect(
      formatAdvisorDisplayName({ name: 'Juan', lastName: 'Pérez' }),
    ).toBe('Juan Pérez');
  });
});
