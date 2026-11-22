import React, { useEffect, useState } from 'react';
import { Plus, Edit2, Trash2, X } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { CustomFieldConfig, CustomFieldSection, CustomFieldType } from '../../types/crm';
import { settingsService } from '../../services/settingsService';
import { btnPrimary, inputCls, labelCls } from './SettingsListManager';

import { confirmDialog } from '../common/confirmDialog';
interface Props {
  /** lead | contact | order | expense | user | form:<id> */
  module: string;
  /** Sales sections can be printed on PDF */
  withShowInPdf?: boolean;
  /** Expense sections can be limited to categories */
  categoryOptions?: string[];
  onChanged?: () => void;
}

const FIELD_TYPES: { value: CustomFieldType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'textarea', label: 'Textarea' },
  { value: 'date', label: 'Date' },
  { value: 'time', label: 'Time' },
  { value: 'photo', label: 'Photo' },
  { value: 'location', label: 'Location' },
  { value: 'dropdown', label: 'Dropdown' },
  { value: 'checkboxes', label: 'Checkboxes' },
  { value: 'radiobuttons', label: 'Radiobuttons' },
];
const typeLabel = (t: string) => FIELD_TYPES.find((x) => x.value === t)?.label || (t === 'image' ? 'Photo' : t);
const hasOptions = (t?: string) => t === 'dropdown' || t === 'checkboxes' || t === 'radiobuttons';

type OptionRow = { name: string; active: boolean };

export const CustomFieldsManager: React.FC<Props> = ({ module, withShowInPdf, categoryOptions, onChanged }) => {
  const [sections, setSections] = useState<CustomFieldSection[]>([]);
  const [fields, setFields] = useState<CustomFieldConfig[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [editSection, setEditSection] = useState<Partial<CustomFieldSection> | null>(null);
  const [editField, setEditField] = useState<(Partial<CustomFieldConfig> & { optionRows?: OptionRow[] }) | null>(null);
  const [error, setError] = useState('');

  const load = async () => {
    const [s, f] = await Promise.all([settingsService.fetchSections(module), settingsService.fetchFields(module)]);
    setSections(s);
    setFields(f);
    setSelected((cur) => (cur && s.some((x) => x.id === cur) ? cur : s[0]?.id || null));
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module]);

  const run = async (fn: () => Promise<void>, after?: () => void) => {
    setError('');
    try {
      await fn();
      after?.();
      await load();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const sectionFields = fields.filter((f) => f.section_id === selected);
  const unsectioned = fields.filter((f) => !f.section_id);
  const current = sections.find((s) => s.id === selected);

  const openField = (f?: CustomFieldConfig) =>
    setEditField(
      f
        ? {
            ...f,
            optionRows: [
              ...(f.options || []).map((name) => ({ name, active: true })),
              ...(f.inactive_options || []).map((name) => ({ name, active: false })),
            ],
          }
        : { label: '', field_type: 'text', is_required: false, is_multiple: false, predefined_list: '', section_id: selected, optionRows: [], order_no: sectionFields.length + 1 }
    );

  const saveField = () =>
    run(async () => {
      if (!editField) return;
      const rows = (editField.optionRows || []).filter((r) => r.name.trim());
      const { optionRows, ...rest } = editField;
      void optionRows;
      await settingsService.saveField({
        ...rest,
        module,
        options: hasOptions(rest.field_type) ? rows.filter((r) => r.active).map((r) => r.name.trim()) : [],
        inactive_options: hasOptions(rest.field_type) ? rows.filter((r) => !r.active).map((r) => r.name.trim()) : [],
      });
    }, () => setEditField(null));

  return (
    <div className="space-y-4">
      {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded">{error}</div>}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Sections */}
        <div className="lg:col-span-2 bg-white border border-gray-200 rounded-lg">
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-gray-100">
            <span className="text-xs font-bold text-gray-800">Sections</span>
            <button className={btnPrimary} onClick={() => setEditSection({ name: '', is_active: true, show_in_pdf: false, categories: [], order_no: sections.length + 1 })}>
              <Plus className="w-3.5 h-3.5" /> Add Section
            </button>
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#f8fafc] text-gray-600">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">Name</th>
                {categoryOptions && <th className="text-left px-3 py-2 font-semibold">Categories</th>}
                <th className="text-left px-3 py-2 font-semibold">Active</th>
                <th className="w-16"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {sections.length === 0 && (
                <tr><td colSpan={4} className="text-center py-6 text-gray-400">No records found</td></tr>
              )}
              {sections.map((s) => (
                <tr key={s.id} onClick={() => setSelected(s.id)} className={`cursor-pointer ${selected === s.id ? 'bg-[#e8eaf6]' : 'hover:bg-gray-50'}`}>
                  <td className="px-3 py-2.5 font-semibold">{s.name}{s.show_in_pdf && <span className="ml-1.5 text-[10px] text-gray-400">PDF</span>}</td>
                  {categoryOptions && <td className="px-3 py-2.5">{s.categories?.length ? s.categories.join(', ') : 'All'}</td>}
                  <td className="px-3 py-2.5">{s.is_active ? 'Yes' : 'No'}</td>
                  <td className="px-2 py-2.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <button onClick={() => setEditSection(s)} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                    <button
                      onClick={async () => (await confirmDialog(`Delete section "${s.name}" and its fields? Values already saved on records are kept.`)) && run(() => settingsService.deleteSection(s.id))}
                      className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Fields of the selected section */}
        <div className="lg:col-span-3 bg-white border border-gray-200 rounded-lg">
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-gray-100">
            <span className="text-xs font-bold text-gray-800">{current ? `${current.name} — Fields` : 'Fields'}</span>
            <button className={btnPrimary} disabled={!current} onClick={() => openField()}>
              <Plus className="w-3.5 h-3.5" /> Add Field
            </button>
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#f8fafc] text-gray-600">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">Label</th>
                <th className="text-left px-3 py-2 font-semibold">Type</th>
                <th className="text-left px-3 py-2 font-semibold">Compulsory</th>
                <th className="w-16"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {[...sectionFields, ...(current ? [] : unsectioned)].length === 0 && (
                <tr><td colSpan={4} className="text-center py-6 text-gray-400">{current ? 'No records found' : 'Add a section first'}</td></tr>
              )}
              {[...sectionFields, ...(current ? [] : unsectioned)].map((f) => (
                <tr key={f.id}>
                  <td className="px-3 py-2.5 font-semibold">
                    {f.label}
                    {hasOptions(f.field_type) && <div className="text-[10px] text-gray-400 font-normal">{(f.options || []).join(', ')}</div>}
                  </td>
                  <td className="px-3 py-2.5">{typeLabel(f.field_type)}{f.is_multiple ? ' (multiple)' : ''}</td>
                  <td className="px-3 py-2.5">{f.is_required ? 'Yes' : 'No'}</td>
                  <td className="px-2 py-2.5 text-right whitespace-nowrap">
                    <button onClick={() => openField(f)} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                    <button
                      onClick={async () => (await confirmDialog(`Delete field "${f.label}"? Values already saved on records are kept.`)) && run(() => settingsService.deleteField(f.id))}
                      className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section dialog */}
      <Modal isOpen={!!editSection} onClose={() => setEditSection(null)} title={editSection?.id ? 'Edit Section' : 'Add Section'} maxWidth="md">
        {editSection && (
          <div className="space-y-3">
            <div>
              <label className={labelCls}>Name <span className="text-rose-500">*</span></label>
              <input className={inputCls} value={editSection.name || ''} onChange={(e) => setEditSection({ ...editSection, name: e.target.value })} autoFocus />
            </div>
            {categoryOptions && (
              <div>
                <label className={labelCls}>Categories <span className="text-gray-400 font-normal">(none selected = All)</span></label>
                <div className="flex flex-wrap gap-3">
                  {categoryOptions.map((c) => (
                    <label key={c} className="flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={(editSection.categories || []).includes(c)}
                        onChange={(e) =>
                          setEditSection({
                            ...editSection,
                            categories: e.target.checked
                              ? [...(editSection.categories || []), c]
                              : (editSection.categories || []).filter((x) => x !== c),
                          })
                        }
                      />
                      {c}
                    </label>
                  ))}
                </div>
              </div>
            )}
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={editSection.is_active ?? true} onChange={(e) => setEditSection({ ...editSection, is_active: e.target.checked })} /> Active
            </label>
            {withShowInPdf && (
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={!!editSection.show_in_pdf} onChange={(e) => setEditSection({ ...editSection, show_in_pdf: e.target.checked })} /> Show in PDF
              </label>
            )}
            <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
              <button onClick={() => setEditSection(null)} className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">Cancel</button>
              <button className={btnPrimary} onClick={() => run(() => settingsService.saveSection({ ...editSection, module }), () => setEditSection(null))}>Save</button>
            </div>
          </div>
        )}
      </Modal>

      {/* Field dialog */}
      <Modal isOpen={!!editField} onClose={() => setEditField(null)} title={editField?.id ? 'Edit Field' : 'Add Field'} maxWidth="lg">
        {editField && (
          <div className="space-y-3">
            <div>
              <label className={labelCls}>Label <span className="text-rose-500">*</span></label>
              <input className={inputCls} value={editField.label || ''} onChange={(e) => setEditField({ ...editField, label: e.target.value })} autoFocus />
            </div>
            <div>
              <label className={labelCls}>Type</label>
              <select className={inputCls} value={editField.field_type === 'image' ? 'photo' : editField.field_type} onChange={(e) => setEditField({ ...editField, field_type: e.target.value as CustomFieldType })}>
                {FIELD_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-5">
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={!!editField.is_required} onChange={(e) => setEditField({ ...editField, is_required: e.target.checked })} /> Compulsory
              </label>
              {editField.field_type === 'dropdown' && (
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={!!editField.is_multiple} onChange={(e) => setEditField({ ...editField, is_multiple: e.target.checked })} /> Multiple Selection
                </label>
              )}
            </div>
            {hasOptions(editField.field_type) && (
              <div className="space-y-2">
                <label className={labelCls}>Options</label>
                {(editField.optionRows || []).map((row, i) => (
                  <div key={i} className="flex gap-2">
                    <input
                      className={inputCls}
                      value={row.name}
                      onChange={(e) => {
                        const rows = [...(editField.optionRows || [])];
                        rows[i] = { ...row, name: e.target.value };
                        setEditField({ ...editField, optionRows: rows });
                      }}
                    />
                    <select
                      className="border border-gray-300 rounded-lg px-2 text-xs"
                      value={row.active ? 'Active' : 'Inactive'}
                      onChange={(e) => {
                        const rows = [...(editField.optionRows || [])];
                        rows[i] = { ...row, active: e.target.value === 'Active' };
                        setEditField({ ...editField, optionRows: rows });
                      }}
                    >
                      <option>Active</option>
                      <option>Inactive</option>
                    </select>
                    <button
                      onClick={() => setEditField({ ...editField, optionRows: (editField.optionRows || []).filter((_, j) => j !== i) })}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <button
                  onClick={() => setEditField({ ...editField, optionRows: [...(editField.optionRows || []), { name: '', active: true }] })}
                  className="text-xs font-semibold text-[#1a237e] hover:underline cursor-pointer"
                >
                  + Add
                </button>
                <div>
                  <label className={labelCls}>Predefined List</label>
                  <select className={inputCls} value={editField.predefined_list || ''} onChange={(e) => setEditField({ ...editField, predefined_list: e.target.value as '' | 'customers' | 'leads' })}>
                    <option value="">Please Select</option>
                    <option value="customers">Customers</option>
                    <option value="leads">Leads</option>
                  </select>
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
              <button onClick={() => setEditField(null)} className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">Cancel</button>
              <button className={btnPrimary} onClick={saveField}>Save</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
