import Resolver from '@forge/resolver';

export { panelHandler } from './resolvers/panel';

const admin = new Resolver();
admin.define('getSeedStatus', () => ({ stub: true }));
export const adminHandler = admin.getDefinitions();

const notImplemented = async () => ({ status: 'error', message: 'Not implemented' });

export const findCandidates = notImplemented;
export const linkRequests = notImplemented;
export const getDraftContext = notImplemented;
