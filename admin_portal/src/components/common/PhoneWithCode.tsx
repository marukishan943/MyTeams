import React from 'react';
import { COUNTRY_LIST } from '../../lib/countries';

const DIALS = [...new Map(COUNTRY_LIST.map((c) => [c.dial, c])).values()];

/** Country-code dropdown ("+91 India") followed by the phone number box. Flag `phone_country_code`. */
export const PhoneWithCode: React.FC<{
  dial: string;
  number: string;
  onChange: (dial: string, number: string) => void;
  placeholder?: string;
  inputClassName?: string;
}> = ({ dial, number, onChange, placeholder = '9876543210', inputClassName = 'flex-1 min-w-0 text-xs px-2.5 outline-none bg-transparent' }) => (
  <div className="flex h-9 border border-gray-300 rounded-lg bg-white overflow-hidden focus-within:ring-2 focus-within:ring-[#3949ab] focus-within:border-[#3949ab]">
    <select
      value={dial}
      onChange={(e) => onChange(e.target.value, number)}
      className="shrink-0 w-[118px] text-xs bg-gray-50 border-r border-gray-300 px-1.5 outline-none cursor-pointer"
      aria-label="Country code"
    >
      {DIALS.map((c) => (
        <option key={c.dial} value={c.dial}>{`+${c.dial} ${c.name}`}</option>
      ))}
    </select>
    <input
      type="tel"
      value={number}
      onChange={(e) => onChange(dial, e.target.value)}
      className={inputClassName}
      placeholder={placeholder}
    />
  </div>
);

/** Country dropdown showing the code next to the name ("India (+91)"). Keeps an unknown stored country selectable. */
export const CountrySelect: React.FC<{
  value: string;
  onChange: (name: string) => void;
  className: string;
}> = ({ value, onChange, className }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} className={className}>
    <option value="">Please Select</option>
    {COUNTRY_LIST.map((c) => (
      <option key={c.name} value={c.name}>{`${c.name} (+${c.dial})`}</option>
    ))}
    {value && !COUNTRY_LIST.some((c) => c.name === value) && <option value={value}>{value}</option>}
  </select>
);
