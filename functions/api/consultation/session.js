import { authResponse, getConsultationSession } from '../../_shared/consultation-auth.js';
import { getConsultationAvailability } from '../../_shared/consultation-budget.js';

export async function onRequestGet({ request, env }) {
  const { state, subject, sessionTag, sessionExpiresAt } = await getConsultationSession(request, env);
  if (!sessionTag) return authResponse(state);
  const details = { sessionTag, sessionExpiresAt };
  if (state === 'unavailable') return authResponse(state, 200, { ...details, canReconnect: true });
  if (state !== 'ready') return authResponse(state, 200, { ...details, signedIn: true });

  const availability = env.ASSETS?.fetch
    ? await getConsultationAvailability(env, subject)
    : { state: 'unavailable' };
  if (availability.voiceAvailable) details.voiceAvailable = true;
  if (availability.accountResetAt !== undefined) details.accountResetAt = availability.accountResetAt;
  if (availability.sharedResetAt !== undefined) details.sharedResetAt = availability.sharedResetAt;
  return authResponse(availability.state, 200, { ...details, signedIn: true });
}
