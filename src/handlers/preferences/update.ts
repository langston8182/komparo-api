import { preferencesToDto } from '../../mappers';
import { PreferencesModel } from '../../models/preferences.model';
import { api, ok } from '../../utils/handler';
import { compact } from '../../utils/validation';
import { validatePreferences } from '../../validators/komparo.validators';

/** PUT /v1/preferences — mise à jour partielle (upsert). */
export const handler = api(async ({ userId, body }) => {
  const data = validatePreferences(body);
  const prefs = await PreferencesModel.findOneAndUpdate(
    { userId },
    { $set: compact(data) },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
  ).lean();
  return ok(preferencesToDto(prefs));
});
