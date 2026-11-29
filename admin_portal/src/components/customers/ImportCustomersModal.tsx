import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, Upload } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { Customer } from '../../types/crm';
import { phoneKey } from '../../lib/phoneKey';
import { describeOwner, type PhoneOwner } from '../../services/phoneService';

interface ImportCustomersModalProps {
  isOpen: boolean;
  onClose: () => void;
  categories: string[];
  staffList: string[];
  onImport: (rows: Partial<Customer>[]) => Promise<number>;
  /** which of these numbers (phone keys) already belong to a lead / customer; rows with such a number are skipped */
  checkNumbers?: (keys: string[]) => Promise<Map<string, PhoneOwner>>;
}

// Header aliases (case/space-insensitive) -> customer column
const HEADER_MAP: Record<string, keyof Customer> = {
  id: 'customer_number', customerid: 'customer_number', customerno: 'customer_number', customer: 'customer_number',
  name: 'name', contactname: 'name', contact: 'name', customername: 'name',
  company: 'company', companyname: 'company',
  phone: 'phone', mobile: 'phone', phonenumber: 'phone',
  email: 'email', website: 'website', gst: 'gst', gstin: 'gst', tin: 'gst',
  category: 'category', status: 'status', active: 'status',
  street: 'street', area: 'area', address: 'address', territory: 'territory',
  city: 'city', state: 'state', pincode: 'pincode', zip: 'pincode', country: 'country',
  location: 'lat_long', latlong: 'lat_long',
  staff: 'staff_name', assignedstaff: 'staff_name', staffname: 'staff_name',
};

const SAMPLE_HEADERS = ['ID', 'Name', 'Company', 'Phone', 'Email', 'Category', 'Active', 'Staff', 'GST', 'Website', 'Address', 'City', 'State', 'Pincode', 'Country'];

function parseStatus(v: unknown): 'Active' | 'Inactive' {
  const s = String(v).trim().toLowerCase();
  return ['no', 'n', 'false', '0', 'inactive'].includes(s) ? 'Inactive' : 'Active';
}

export const ImportCustomersModal: React.FC<ImportCustomersModalProps> = ({ isOpen, onClose, categories, staffList, onImport, checkNumbers }) => {
  const [rows, setRows] = useState<Partial<Customer>[]>([]);
  const [fileName, setFileName] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');

  const defaultCategory = categories[0] || 'New';

  const reset = () => {
    setRows([]);
    setFileName('');
    setErrors([]);
    setResult('');
  };

  const handleFile = async (file: File) => {
    reset();
    setFileName(file.name);
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
    const errs: string[] = [];
    const parsed: Partial<Customer>[] = [];
    raw.forEach((r, idx) => {
      const cust: Record<string, unknown> = {};
      for (const [header, value] of Object.entries(r)) {
        const col = HEADER_MAP[header.toLowerCase().replace(/[^a-z]/g, '')];
        if (col && value !== '') cust[col] = typeof value === 'string' ? value.trim() : value;
      }
      if (!cust.name && !cust.company) {
        errs.push(`Row ${idx + 2}: missing Name/Company — skipped`);
        return;
      }
      if (!cust.name) cust.name = cust.company;
      if (!cust.phone) {
        errs.push(`Row ${idx + 2}: missing Phone — skipped`);
        return;
      }
      cust.phone = String(cust.phone);
      if (cust.customer_number != null) cust.customer_number = String(cust.customer_number);
      if (cust.category) {
        const match = categories.find((c) => c.toLowerCase() === String(cust.category).toLowerCase());
        if (!match) errs.push(`Row ${idx + 2}: unknown category "${cust.category}" — set to ${defaultCategory}`);
        cust.category = match || defaultCategory;
      }
      cust.status = cust.status != null ? parseStatus(cust.status) : 'Active';
      if (cust.staff_name) {
        const match = staffList.find((s) => s.toLowerCase() === String(cust.staff_name).toLowerCase());
        if (match) cust.staff_name = match;
      }
      if (!cust.address && (cust.street || cust.area)) {
        cust.address = [cust.street, cust.area].filter(Boolean).join(', ');
      }
      (cust as Record<string, unknown>).__row = idx + 2;
      parsed.push(cust as Partial<Customer>);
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

  const downloadSample = () => {
    const ws = XLSX.utils.aoa_to_sheet([
      SAMPLE_HEADERS,
      ['', 'Rajesh Patel', 'Patel Trading Co.', '9876543210', 'rajesh@example.com', defaultCategory, 'Yes', '', staffList[0] || '', '', '', 'Kalawad Road', 'RAJKOT', 'GUJARAT', '360005', 'India'],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Customers');
    XLSX.writeFile(wb, 'Customers_Import_Sample.xlsx');
  };

  const doImport = async () => {
    setBusy(true);
    try {
      const n = await onImport(rows);
      setResult(`${n} customers imported successfully.`);
      setRows([]);
    } catch (e) {
      setResult(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    reset();
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={close} title="Import Customers" maxWidth="2xl">
      <div className="space-y-4 text-xs">
        <p className="text-gray-600">
          Upload an Excel (.xlsx) or CSV file. The first row must contain column headers such as
          <span className="font-semibold"> Name, Company, Phone, Email, Category, Active, Staff, City</span>.
          Leave <span className="font-semibold">ID</span> empty to auto-number.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded font-semibold cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Choose File</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) handleFile(f);
              }}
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
                  {['ID', 'Name', 'Company', 'Phone', 'Category', 'Active', 'Staff', 'City'].map((h) => (
                    <th key={h} className="px-2 py-1.5 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.slice(0, 50).map((r, i) => (
                  <tr key={i}>
                    <td className="px-2 py-1">{r.customer_number || 'auto'}</td>
                    <td className="px-2 py-1">{r.name}</td>
                    <td className="px-2 py-1">{r.company}</td>
                    <td className="px-2 py-1">{r.phone}</td>
                    <td className="px-2 py-1">{r.category || defaultCategory}</td>
                    <td className="px-2 py-1">{r.status === 'Inactive' ? 'No' : 'Yes'}</td>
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
          <button onClick={close} className="px-4 py-2 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
            Close
          </button>
          <button
            disabled={!rows.length || busy}
            onClick={doImport}
            className="px-4 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg font-semibold disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Importing…' : `Import ${rows.length || ''} Customers`}
          </button>
        </div>
      </div>
    </Modal>
  );
};
