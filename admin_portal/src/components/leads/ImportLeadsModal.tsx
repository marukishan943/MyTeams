import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, Upload } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { CrmConfig, Lead } from '../../types/crm';
import { COUNTRY_LIST, dialOfCountry } from '../../lib/countries';
import { phoneKey } from '../../lib/phoneKey';
import { describeOwner, type PhoneOwner } from '../../services/phoneService';

interface ImportLeadsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: CrmConfig;
  staffList: string[];
  onImport: (rows: Partial<Lead>[]) => Promise<number>;
  /**
   * flag `phone_country_code`: the sample file follows the Add Lead form (Country Code, Phone, Country, custom fields…),
   * Country Code + Phone are saved as "+<code> <number>" and custom-field columns are imported. Off = unchanged.
   */
  leadFormFormat?: boolean;
  /** which of these numbers (phone keys) already belong to a lead / customer; rows with such a number are skipped */
  checkNumbers?: (keys: string[]) => Promise<Map<string, PhoneOwner>>;
}

// Header aliases (case/space-insensitive) -> lead column
const HEADER_MAP: Record<string, keyof Lead> = {
  id: 'lead_number', leadid: 'lead_number', leadno: 'lead_number', lead: 'lead_number',
  name: 'name', contactname: 'name', contact: 'name',
  company: 'company', companyname: 'company',
  phone: 'phone', mobile: 'phone', phonenumber: 'phone',
  email: 'email', website: 'website', gst: 'gst', gstin: 'gst', tin: 'gst',
  title: 'title', note: 'note', notes: 'note',
  street: 'street', area: 'area', address: 'address',
  city: 'city', state: 'state', pincode: 'pincode', zip: 'pincode', country: 'country',
  location: 'lat_long', latlong: 'lat_long',
  source: 'source', stage: 'stage', status: 'stage',
  staff: 'staff_name', assignedstaff: 'staff_name', staffname: 'staff_name',
  value: 'value', rating: 'rating', date: 'date', campaign: 'campaign',
  gstno: 'gst', zippincode: 'pincode', locationlatlong: 'lat_long',
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');

const SAMPLE_HEADERS = ['ID', 'Date', 'Name', 'Company', 'Phone', 'Email', 'Title', 'Note', 'Source', 'Stage', 'Staff', 'Value', 'Street', 'Area', 'City', 'State', 'Pincode', 'Country'];

function parseDate(v: unknown): string | undefined {
  if (v == null || v === '') return undefined;
  if (typeof v === 'number') {
    // Excel serial date (days since 1899-12-30)
    const d = new Date(Math.round((v - 25569) * 86400000));
    if (!isNaN(d.getTime())) return `${d.toISOString().slice(0, 10)}T00:00:00+05:30`;
  }
  const s = String(v).trim();
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}T00:00:00+05:30`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}

export const ImportLeadsModal: React.FC<ImportLeadsModalProps> = ({ isOpen, onClose, config, staffList, onImport, leadFormFormat = false, checkNumbers }) => {
  const [rows, setRows] = useState<Partial<Lead>[]>([]);
  const [fileName, setFileName] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');

  const reset = () => {
    setRows([]);
    setFileName('');
    setErrors([]);
    setResult('');
  };

  const matchKey = (value: string, list: { key: string; name: string }[]) => {
    const v = value.trim().toLowerCase();
    return list.find((x) => x.key.toLowerCase() === v || x.name.toLowerCase() === v)?.key;
  };

  const handleFile = async (file: File) => {
    reset();
    setFileName(file.name);
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
    const errs: string[] = [];
    const parsed: Partial<Lead>[] = [];
    // Add Lead form custom fields: a column named like the field's label fills that field
    const customByHeader = new Map(leadCustomFields.map((f) => [norm(f.label), f.field_key]));
    raw.forEach((r, idx) => {
      const lead: Record<string, unknown> = {};
      const custom: Record<string, unknown> = {};
      let dialRaw = '';
      for (const [header, value] of Object.entries(r)) {
        const h = norm(header);
        if (leadFormFormat && (h === 'countrycode' || h === 'dialcode')) {
          dialRaw = String(value ?? '').replace(/\D/g, '');
          continue;
        }
        const customKey = leadFormFormat ? customByHeader.get(h) : undefined;
        if (customKey) {
          if (value !== '') custom[customKey] = typeof value === 'string' ? value.trim() : value;
          continue;
        }
        const col = HEADER_MAP[h];
        if (col && value !== '') lead[col] = typeof value === 'string' ? value.trim() : value;
      }
      if (!lead.name && !lead.company) {
        errs.push(`Row ${idx + 2}: missing Name/Company — skipped`);
        return;
      }
      if (!lead.name) lead.name = lead.company;
      if (lead.phone != null) lead.phone = String(lead.phone);
      if (leadFormFormat && lead.phone) {
        // saved as "+<country code> <number>", like the Add Lead form
        const number = String(lead.phone).trim();
        if (!number.startsWith('+')) {
          const dial = dialRaw || dialOfCountry(String(lead.country || '')) || '';
          if (dial) lead.phone = `+${dial} ${number}`;
        }
      }
      if (lead.lead_number != null) lead.lead_number = String(lead.lead_number);
      if (lead.stage) {
        const k = matchKey(String(lead.stage), config.stages);
        if (!k) errs.push(`Row ${idx + 2}: unknown stage "${lead.stage}" — set to default`);
        lead.stage = k || config.stages.find((s) => s.is_default && s.status === 'open')?.key || 'newLead';
      }
      if (lead.source) {
        const k = matchKey(String(lead.source), config.sources);
        if (!k) errs.push(`Row ${idx + 2}: unknown source "${lead.source}" — set to Others`);
        lead.source = k || 'others';
      }
      if (lead.staff_name) {
        const match = staffList.find((s) => s.toLowerCase() === String(lead.staff_name).toLowerCase());
        if (match) lead.staff_name = match;
      }
      if (lead.date) lead.date = parseDate(lead.date);
      if (lead.value != null) lead.value = Number(lead.value) || 0;
      if (lead.rating != null) lead.rating = Math.max(0, Math.min(5, Number(lead.rating) || 0));
      lead.custom_fields = { ...custom, note: lead.note || '' };
      (lead as Record<string, unknown>).__row = idx + 2;
      parsed.push(lead as Partial<Lead>);
    });

    // one mobile number = one lead / customer: skip rows whose number already exists, or repeats earlier in this file
    let kept = parsed;
    if (checkNumbers) {
      const existing = await checkNumbers(parsed.map((r) => phoneKey(r.phone)).filter((k): k is string => !!k));
      const seen = new Set<string>();
      kept = parsed.filter((r) => {
        const k = phoneKey(r.phone);
        const row = (r as Record<string, unknown>).__row;
        if (!k) return true;
        const owner = existing.get(k);
        if (owner) {
          errs.push(`Row ${row}: mobile ${r.phone} is already used by ${describeOwner(owner)} — skipped`);
          return false;
        }
        if (seen.has(k)) {
          errs.push(`Row ${row}: mobile ${r.phone} is repeated in this file — skipped`);
          return false;
        }
        seen.add(k);
        return true;
      });
    }
    kept.forEach((r) => delete (r as Record<string, unknown>).__row);
    setRows(kept);
    setErrors(errs);
  };

  const leadCustomFields = config.customFields.filter(
    (f) => f.module === 'lead' && !['reference', 'note', 'image'].includes(f.field_key)
  );

  // Same columns, same order as the Add Lead form (+ Country Code before Phone)
  const downloadFormSample = () => {
    const firstOf = (v?: string[]) => (v && v.length ? v[0] : '');
    const sourceName = config.sources.find((s) => s.is_default)?.name || config.sources[0]?.name || '';
    const stageName = config.stages.find((s) => s.is_default && s.status === 'open')?.name || config.stages[0]?.name || '';
    const columns: [string, string | number][] = [
      ['Date', new Date().toLocaleDateString('en-GB')],
      ['Source', sourceName],
      ['Stage', stageName],
      ['Rating', 3],
      ...(config.campaigns.length > 0 ? ([['Campaign', config.campaigns[0].name]] as [string, string][]) : []),
      ...leadCustomFields.map((f): [string, string] => [f.label, firstOf(f.options)]),
      ['Note', 'REI EXPO'],
      ['Name', 'Rajesh Patel'],
      ['Company', 'Patel Trading Co.'],
      ['Country Code', '91'],
      ['Phone', '9876543210'],
      ['Email', 'rajesh@example.com'],
      ['Website', ''],
      ['GST No.', ''],
      ['Staff', staffList[0] || ''],
      ['Location (Lat, Long)', ''],
      ['Address', 'Street, area, landmark'],
      ['City', 'RAJKOT'],
      ['State', 'GUJARAT'],
      ['Pincode', ''],
      ['Country', 'India'],
    ];
    const ws = XLSX.utils.aoa_to_sheet([columns.map((c) => c[0]), columns.map((c) => c[1])]);
    ws['!cols'] = columns.map((c) => ({ wch: Math.max(12, String(c[0]).length + 4) }));
    const help = XLSX.utils.aoa_to_sheet([
      ['Country', 'Country Code'],
      ...COUNTRY_LIST.map((c) => [c.name, c.dial]),
    ]);
    help['!cols'] = [{ wch: 28 }, { wch: 14 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Leads');
    XLSX.utils.book_append_sheet(wb, help, 'Country Codes');
    XLSX.writeFile(wb, 'Leads_Import_Sample.xlsx');
  };

  const downloadSample = () => {
    if (leadFormFormat) return downloadFormSample();
    const ws =XLSX.utils.aoa_to_sheet([SAMPLE_HEADERS, ['', new Date().toLocaleDateString('en-GB'), 'Rajesh Patel', 'Patel Trading Co.', '9876543210', 'rajesh@example.com', 'Requirement', 'REI EXPO', '', 'Call', 'New', staffList[0] || '', '0', '', '', 'RAJKOT', 'GUJARAT', '', 'India']]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Leads');
    XLSX.writeFile(wb, 'Leads_Import_Sample.xlsx');
  };

  const doImport = async () => {
    setBusy(true);
    try {
      const n = await onImport(rows);
      setResult(`${n} leads imported successfully.`);
      setRows([]);
    } catch (e) {
      setResult(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={() => { reset(); onClose(); }} title="Import Leads" maxWidth="2xl">
      <div className="space-y-4 text-xs">
        <p className="text-gray-600">
          Upload an Excel (.xlsx) or CSV file. The first row must contain column headers such as
          <span className="font-semibold"> Name, Company, Phone, Email, Title, Source, Stage, Staff, City</span>.
          Leave <span className="font-semibold">ID</span> empty to auto-number.
          {leadFormFormat && (
            <> Download the sample: it has the same columns as the Add Lead form. Give <span className="font-semibold">Country Code</span> (e.g. 91, 971) and <span className="font-semibold">Phone</span> in separate columns; the second sheet lists all country codes.</>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded font-semibold cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Choose File</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
            />
          </label>
          <button onClick={downloadSample} className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-gray-300 rounded font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
            <Download className="w-3.5 h-3.5" />
            <span>Download Sample</span>
          </button>
          {fileName && <span className="text-gray-500">{fileName}</span>}
        </div>

        {rows.length > 0 && (
          <div className="border border-gray-200 rounded-lg overflow-x-auto max-h-64">
            <table className="w-full text-left">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  {['ID', 'Name', 'Company', 'Phone', 'Stage', 'Source', 'Staff', 'City'].map((h) => (
                    <th key={h} className="px-2 py-1.5 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.slice(0, 50).map((r, i) => (
                  <tr key={i}>
                    <td className="px-2 py-1">{r.lead_number || 'auto'}</td>
                    <td className="px-2 py-1">{r.name}</td>
                    <td className="px-2 py-1">{r.company}</td>
                    <td className="px-2 py-1">{r.phone}</td>
                    <td className="px-2 py-1">{config.stages.find((s) => s.key === r.stage)?.name || r.stage || 'New'}</td>
                    <td className="px-2 py-1">{config.sources.find((s) => s.key === r.source)?.name || r.source || 'Call'}</td>
                    <td className="px-2 py-1">{r.staff_name}</td>
                    <td className="px-2 py-1">{r.city}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 50 && <div className="p-2 text-gray-500">…and {rows.length - 50} more rows</div>}
          </div>
        )}

        {errors.length > 0 && (
          <div className="p-2.5 bg-amber-50 border border-amber-200 text-amber-800 rounded max-h-32 overflow-y-auto">
            {errors.map((e, i) => (
              <div key={i}>{e}</div>
            ))}
          </div>
        )}
        {result && <div className="p-2.5 bg-blue-50 border border-blue-200 text-blue-800 rounded">{result}</div>}

        <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
          <button onClick={() => { reset(); onClose(); }} className="px-4 py-2 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
            Close
          </button>
          <button
            disabled={!rows.length || busy}
            onClick={doImport}
            className="px-4 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg font-semibold disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Importing…' : `Import ${rows.length || ''} Leads`}
          </button>
        </div>
      </div>
    </Modal>
  );
};
