import { LeadVoiceCallsAdminController } from './lead-voice-calls-admin.controller';

describe('LeadVoiceCallsAdminController', () => {
  const query = { from: '2026-12-01T05:00:00.000Z', to: '2026-12-08T04:59:59.999Z' };
  let adminService: {
    listCalls: jest.Mock;
    listCallsGroupedByLead: jest.Mock;
    getSummary: jest.Mock;
    getCallDetail: jest.Mock;
    getCallTranscript: jest.Mock;
    getSessionDrawer: jest.Mock;
  };
  let controller: LeadVoiceCallsAdminController;

  beforeEach(() => {
    adminService = {
      listCalls: jest.fn().mockResolvedValue({ items: [] }),
      listCallsGroupedByLead: jest.fn().mockResolvedValue({ items: [] }),
      getSummary: jest.fn().mockResolvedValue({}),
      getCallDetail: jest.fn().mockResolvedValue({}),
      getCallTranscript: jest.fn().mockResolvedValue({ items: [] }),
      getSessionDrawer: jest.fn().mockResolvedValue({}),
    };
    controller = new LeadVoiceCallsAdminController(adminService as never);
  });

  it('lists flat by default', async () => {
    await controller.listCalls(query);
    expect(adminService.listCalls).toHaveBeenCalledWith(query);
    expect(adminService.listCallsGroupedByLead).not.toHaveBeenCalled();
  });

  it('groups by lead when requested', async () => {
    await controller.listCalls({ ...query, groupBy: 'lead' });
    expect(adminService.listCallsGroupedByLead).toHaveBeenCalled();
  });

  it('delegates summary, detail and transcript', async () => {
    await controller.getSummary(query);
    await controller.getCallDetail('abc');
    await controller.getCallTranscript('abc');
    expect(adminService.getSummary).toHaveBeenCalledWith(query);
    expect(adminService.getCallDetail).toHaveBeenCalledWith('abc');
    expect(adminService.getCallTranscript).toHaveBeenCalledWith('abc');
  });

  it('delegates the session drawer lookup', async () => {
    await controller.getSessionDrawer('abc');
    expect(adminService.getSessionDrawer).toHaveBeenCalledWith('abc');
  });
});
