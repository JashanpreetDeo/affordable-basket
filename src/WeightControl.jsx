import {useEffect,useState} from 'react';
import {gramsFromKg,MAX_WEIGHT_GRAMS,WEIGHT_STEP_GRAMS} from '../shared/weight-pricing.js';
import './weight-controls.css';

export function WeightControl({grams=1000,onChange,onValidityChange,disabled=false,label='Weight'}) {
  const [draft,setDraft]=useState(String(grams/1000));
  const [invalid,setInvalid]=useState(false);
  useEffect(()=>{setDraft(String(grams/1000));setInvalid(false);},[grams]);
  function edit(value) {
    setDraft(value);
    const parsed=gramsFromKg(value);
    setInvalid(parsed===null);
    onValidityChange?.(parsed!==null);
    if(parsed!==null)onChange(parsed);
  }
  return <div className="ab-weight-picker">
    <label>Weight<span className="ab-weight-input">
      <button type="button" disabled={disabled||grams<=1} aria-label={`Decrease ${label} by 0.25 kg`} onClick={()=>edit(String(Math.max(1,grams-WEIGHT_STEP_GRAMS)/1000))}>−</button>
      <input type="number" inputMode="decimal" min="0.001" max="100" step="0.001" value={draft} disabled={disabled}
        aria-label={`${label} in kilograms`} aria-invalid={invalid} onChange={event=>edit(event.target.value)}
        onBlur={()=>{if(gramsFromKg(draft)===null){setDraft(String(grams/1000));setInvalid(false);onValidityChange?.(true);}}}/>
      <span>kg</span>
      <button type="button" disabled={disabled||grams>=MAX_WEIGHT_GRAMS} aria-label={`Increase ${label} by 0.25 kg`} onClick={()=>edit(String(Math.min(MAX_WEIGHT_GRAMS,grams+WEIGHT_STEP_GRAMS)/1000))}>+</button>
    </span></label>
    {invalid&&<small role="status">Enter a weight between 0.001 and 100 kg.</small>}
  </div>;
}
