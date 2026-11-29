import { PresenceService } from './presence.service.js';

describe('PresenceService', () => {
  let presence: PresenceService;

  beforeEach(() => {
    presence = new PresenceService();
  });

  describe('connection presence', () => {
    it('is not connected before any socket is added', () => {
      expect(presence.isUserConnected('u1')).toBe(false);
    });

    it('is connected once a socket is added', () => {
      presence.addSocket('u1', 's1');
      expect(presence.isUserConnected('u1')).toBe(true);
    });

    it('stays connected while any of several sockets remains', () => {
      presence.addSocket('u1', 's1');
      presence.addSocket('u1', 's2');
      presence.removeSocket('s1');
      expect(presence.isUserConnected('u1')).toBe(true);
      presence.removeSocket('s2');
      expect(presence.isUserConnected('u1')).toBe(false);
    });

    it('does not throw removing a socket that was never added', () => {
      expect(() => presence.removeSocket('ghost')).not.toThrow();
    });
  });

  describe('conversation presence', () => {
    it('is not in a conversation before joining', () => {
      expect(presence.isUserInConversation('c1', 'u1')).toBe(false);
    });

    it('is in a conversation after joining', () => {
      presence.addSocket('u1', 's1');
      presence.joinConversation('c1', 'u1', 's1');
      expect(presence.isUserInConversation('c1', 'u1')).toBe(true);
    });

    it('leaves a conversation explicitly', () => {
      presence.addSocket('u1', 's1');
      presence.joinConversation('c1', 'u1', 's1');
      presence.leaveConversation('c1', 'u1', 's1');
      expect(presence.isUserInConversation('c1', 'u1')).toBe(false);
    });

    it('leaves every conversation a socket had open when it disconnects', () => {
      presence.addSocket('u1', 's1');
      presence.joinConversation('c1', 'u1', 's1');
      presence.joinConversation('c2', 'u1', 's1');
      presence.removeSocket('s1');
      expect(presence.isUserInConversation('c1', 'u1')).toBe(false);
      expect(presence.isUserInConversation('c2', 'u1')).toBe(false);
    });

    it('keeps a conversation open on another socket of the same user when one disconnects', () => {
      presence.addSocket('u1', 's1');
      presence.addSocket('u1', 's2');
      presence.joinConversation('c1', 'u1', 's1');
      presence.joinConversation('c1', 'u1', 's2');
      presence.removeSocket('s1');
      expect(presence.isUserInConversation('c1', 'u1')).toBe(true);
    });

    it('reports every user currently in a conversation, deduped across their own sockets', () => {
      presence.addSocket('u1', 's1');
      presence.addSocket('u1', 's2');
      presence.addSocket('u2', 's3');
      presence.joinConversation('c1', 'u1', 's1');
      presence.joinConversation('c1', 'u1', 's2');
      presence.joinConversation('c1', 'u2', 's3');
      expect(presence.onlineInConversation('c1').sort()).toEqual(['u1', 'u2']);
    });

    it('does not affect a different conversation', () => {
      presence.addSocket('u1', 's1');
      presence.joinConversation('c1', 'u1', 's1');
      expect(presence.isUserInConversation('c2', 'u1')).toBe(false);
    });
  });
});
