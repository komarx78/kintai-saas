import { supabase } from './supabase';

export type DocCoordinateKey =
  | 'tax_doc_coordinates'
  | 'bonus_doc_coordinates'
  | 'employment_acq_doc_coordinates'
  | 'employment_loss_doc_coordinates'
  | 'health_pension_acq_doc_coordinates'
  | 'health_pension_loss_doc_coordinates'
  | 'monthly_revision_doc_coordinates'
  | 'spouse_doc_coordinates';

/**
 * テナント別の帳票印字座標を実在JSONBカラム（tenants.work_calendar_settings.doc_coordinates）から安全に取得
 * 個別カラム未追加環境でも 400 Bad Request を一切発生させずマルチテナント完全分離で実DB永続化する
 */
export async function fetchTenantDocCoordinates<T = any>(
  tenantId: string | undefined | null,
  docKey: DocCoordinateKey
): Promise<T[] | null> {
  if (!tenantId) return null;
  try {
    const { data, error } = await supabase
      .from('tenants')
      .select('work_calendar_settings')
      .eq('id', tenantId)
      .maybeSingle();

    if (error || !data) return null;
    const wcs = (data.work_calendar_settings as Record<string, any>) || {};
    const coords = wcs?.doc_coordinates?.[docKey];
    if (Array.isArray(coords) && coords.length > 0) {
      return coords as T[];
    }
  } catch (err) {
    console.warn(`fetchTenantDocCoordinates(${docKey}) warning:`, err);
  }
  return null;
}

/**
 * テナント別の帳票印字座標を実在JSONBカラム（tenants.work_calendar_settings.doc_coordinates）へ安全にマージ保存
 */
export async function saveTenantDocCoordinates<T = any>(
  tenantId: string | undefined | null,
  docKey: DocCoordinateKey,
  fields: T[]
): Promise<boolean> {
  if (!tenantId) return false;
  try {
    const { data: current, error: fetchErr } = await supabase
      .from('tenants')
      .select('work_calendar_settings')
      .eq('id', tenantId)
      .maybeSingle();

    if (fetchErr) {
      console.warn(`saveTenantDocCoordinates fetch(${docKey}) error:`, fetchErr);
      return false;
    }

    const prevWcs = ((current?.work_calendar_settings as Record<string, any>) || {});
    const prevDocCoords = ((prevWcs.doc_coordinates as Record<string, any>) || {});
    const nextWcs = {
      ...prevWcs,
      doc_coordinates: {
        ...prevDocCoords,
        [docKey]: fields
      }
    };

    const { error: updateErr } = await supabase
      .from('tenants')
      .update({
        work_calendar_settings: nextWcs,
        updated_at: new Date().toISOString()
      })
      .eq('id', tenantId);

    if (updateErr) {
      console.warn(`saveTenantDocCoordinates update(${docKey}) error:`, updateErr);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`saveTenantDocCoordinates(${docKey}) exception:`, err);
    return false;
  }
}
