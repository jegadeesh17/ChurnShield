export { panelHandler } from './resolvers/panel';
export { adminHandler } from './resolvers/admin';

const notImplemented = async () => ({ status: 'error', message: 'Not implemented' });
export const findCandidates = notImplemented;
export const linkRequests = notImplemented;
export const getDraftContext = notImplemented;
