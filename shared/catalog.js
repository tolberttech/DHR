// Clinical pick-lists. These are starting lists: each facility's clinical lead
// must check them against current Ministry of Health guidance before live use.

export const COUNTIES = ['Bomi', 'Bong', 'Gbarpolu', 'Grand Bassa', 'Grand Cape Mount', 'Grand Gedeh',
  'Grand Kru', 'Lofa', 'Margibi', 'Maryland', 'Montserrado', 'Nimba', 'River Cess', 'River Gee', 'Sinoe'];

// notify: priority condition that should be reported to the surveillance officer at once.
// [ICD-10 code, name, notify, common]
export const DIAGNOSES = [
  ['B50.9', 'Malaria, uncomplicated', 0, 1],
  ['B50.8', 'Malaria, severe', 0, 0],
  ['O98.6', 'Malaria in pregnancy', 0, 0],
  ['J06.9', 'Upper respiratory infection', 0, 1],
  ['J18.9', 'Pneumonia', 0, 1],
  ['A09', 'Diarrhoea, acute watery', 0, 1],
  ['A03.9', 'Bloody diarrhoea (dysentery)', 1, 0],
  ['A01.0', 'Typhoid fever', 0, 1],
  ['A00.9', 'Cholera (suspected or confirmed)', 1, 0],
  ['N39.0', 'Urinary tract infection', 0, 1],
  ['A64', 'Sexually transmitted infection', 0, 0],
  ['N73.9', 'Pelvic inflammatory disease', 0, 0],
  ['I10', 'Hypertension', 0, 1],
  ['E11.9', 'Diabetes, type 2', 0, 0],
  ['D64.9', 'Anaemia', 0, 0],
  ['E43', 'Severe acute malnutrition', 0, 0],
  ['E44.0', 'Moderate acute malnutrition', 0, 0],
  ['K29.7', 'Gastritis', 0, 0],
  ['L08.9', 'Skin infection', 0, 0],
  ['B86', 'Scabies', 0, 0],
  ['B82.0', 'Intestinal worms', 0, 0],
  ['H66.9', 'Ear infection (otitis media)', 0, 0],
  ['H10.9', 'Conjunctivitis', 0, 0],
  ['T14.9', 'Injury', 0, 0],
  ['T30.0', 'Burn', 0, 0],
  ['T63.0', 'Snake bite', 0, 0],
  ['J45.9', 'Asthma', 0, 0],
  ['G40.9', 'Epilepsy', 0, 0],
  ['B24', 'HIV disease', 0, 0],
  ['A16.2', 'Tuberculosis, pulmonary', 0, 0],
  ['B18.1', 'Hepatitis B, chronic', 0, 0],
  ['Z34.9', 'Normal pregnancy (antenatal care)', 0, 0],
  ['O14.9', 'Pre-eclampsia', 0, 0],
  ['O72.1', 'Postpartum haemorrhage', 0, 0],
  ['P36.9', 'Newborn sepsis', 0, 0],
  ['F32.9', 'Depression', 0, 0],
  ['M54.5', 'Low back pain', 0, 0],
  ['K08.9', 'Dental problem', 0, 0],
  ['B05.9', 'Measles', 1, 0],
  ['A95.9', 'Yellow fever', 1, 0],
  ['A96.2', 'Lassa fever', 1, 0],
  ['A98.4', 'Ebola virus disease', 1, 0],
  ['A80.9', 'Acute flaccid paralysis (suspected polio)', 1, 0],
  ['G03.9', 'Meningitis', 1, 0],
  ['Z20.3', 'Animal bite (rabies exposure)', 1, 0],
  ['A33', 'Neonatal tetanus', 1, 0],
  ['B04', 'Mpox', 1, 0],
  ['U07.1', 'COVID-19', 1, 0],
].map(([code, name, notify, common]) => ({ code, name, notify: !!notify, common: !!common }));

export const MEDICINES = [
  'Artemether/lumefantrine 20/120 mg tablet', 'Artesunate/amodiaquine tablet', 'Artesunate 60 mg injection',
  'Sulfadoxine/pyrimethamine 500/25 mg tablet', 'Paracetamol 500 mg tablet', 'Paracetamol 120 mg/5 ml syrup',
  'Ibuprofen 400 mg tablet', 'Diclofenac 50 mg tablet', 'Aspirin 75 mg tablet',
  'Amoxicillin 250 mg dispersible tablet', 'Amoxicillin 500 mg capsule', 'Amoxicillin/clavulanate 625 mg tablet',
  'Ampicillin 1 g injection', 'Benzylpenicillin injection', 'Cloxacillin 500 mg capsule', 'Ceftriaxone 1 g injection',
  'Ciprofloxacin 500 mg tablet', 'Azithromycin 500 mg tablet', 'Doxycycline 100 mg tablet',
  'Metronidazole 400 mg tablet', 'Cotrimoxazole 480 mg tablet', 'Gentamicin 80 mg injection',
  'Oral rehydration salts (ORS) sachet', 'Zinc 20 mg tablet', 'Ferrous sulfate/folic acid tablet', 'Folic acid 5 mg tablet',
  'Vitamin A 200,000 IU capsule', 'Albendazole 400 mg tablet', 'Mebendazole 500 mg tablet',
  'Amlodipine 5 mg tablet', 'Hydrochlorothiazide 25 mg tablet', 'Methyldopa 250 mg tablet', 'Enalapril 5 mg tablet',
  'Metformin 500 mg tablet', 'Glibenclamide 5 mg tablet', 'Omeprazole 20 mg capsule',
  'Salbutamol inhaler 100 mcg', 'Prednisolone 5 mg tablet', 'Chlorphenamine 4 mg tablet', 'Oxytocin 10 IU injection',
  'Magnesium sulfate injection', 'Benzyl benzoate lotion', 'Clotrimazole cream', 'Tetracycline eye ointment 1%',
];
export const COMMON_MEDICINES = [0, 4, 10, 22, 23, 19];

// Words a nurse may write under "allergies" -> medicines that belong to that family.
const ALLERGY_FAMILIES = [
  [/penicil|amoxi|ampici|cloxa/i, /cillin/i],
  [/sulf|sulpha|cotrim|septrin|bactrim|fansidar/i, /cotrimoxazole|sulfadoxine/i],
  [/nsaid|ibuprofen|aspirin|diclofenac/i, /ibuprofen|diclofenac|aspirin/i],
  [/cef|ceph/i, /^cef/i],
];
/** True when a medicine looks unsafe given the free-text allergy note. */
export function allergyMatch(allergies, medicine) {
  if (!allergies || !medicine) return false;
  if (ALLERGY_FAMILIES.some(([a, m]) => a.test(allergies) && m.test(medicine))) return true;
  const drugs = medicine.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 5 && !/^(sulf\w*|tablet|capsule|injection|sachet|dispersible|inhaler|lotion|ointment)$/.test(w));
  const words = allergies.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 4);
  return drugs.some((d) => words.some((w) => d.startsWith(w) || w.startsWith(d)));
}

// kind: posneg | number | text
export const LAB_TESTS = [
  ['mal-rdt', 'Malaria rapid test (RDT)', 'posneg', '', 1], ['mal-bs', 'Malaria blood smear', 'posneg', '', 1],
  ['hb', 'Haemoglobin', 'number', 'g/dL', 1], ['glu', 'Blood glucose', 'number', 'mg/dL', 1],
  ['urine', 'Urinalysis', 'text', '', 1], ['preg', 'Pregnancy test', 'posneg', '', 1],
  ['hiv', 'HIV rapid test', 'posneg', '', 0], ['syph', 'Syphilis test', 'posneg', '', 0],
  ['hbsag', 'Hepatitis B (HBsAg)', 'posneg', '', 0], ['widal', 'Typhoid test', 'posneg', '', 0],
  ['stool', 'Stool examination', 'text', '', 0], ['afb', 'TB sputum smear (AFB)', 'posneg', '', 0],
  ['wbc', 'White blood cell count', 'number', '×10⁹/L', 0], ['cbc', 'Full blood count', 'text', '', 0],
  ['group', 'Blood group', 'text', '', 0], ['creat', 'Creatinine', 'number', 'mg/dL', 0],
  ['other', 'Other test', 'text', '', 0],
].map(([code, name, kind, unit, common]) => ({ code, name, kind, unit, common: !!common }));

export const VACCINES = [
  ['BCG', 'BCG'], ['OPV', 'Oral polio (OPV)'], ['IPV', 'Injected polio (IPV)'], ['PENTA', 'Pentavalent'],
  ['PCV', 'Pneumococcal (PCV)'], ['ROTA', 'Rotavirus'], ['MCV', 'Measles'], ['YF', 'Yellow fever'],
  ['TCV', 'Typhoid conjugate'], ['MAL', 'Malaria vaccine'], ['HPV', 'HPV'], ['TD', 'Tetanus-diphtheria (Td)'],
  ['HEPB', 'Hepatitis B'], ['COV', 'COVID-19'], ['RAB', 'Rabies'],
].map(([code, name]) => ({ code, name }));

// Routine infant schedule: [vaccine, dose number, age in days when due].
export const EPI_SCHEDULE = [
  ['BCG', 1, 0], ['OPV', 0, 0],
  ['PENTA', 1, 42], ['OPV', 1, 42], ['PCV', 1, 42], ['ROTA', 1, 42],
  ['PENTA', 2, 70], ['OPV', 2, 70], ['PCV', 2, 70], ['ROTA', 2, 70],
  ['PENTA', 3, 98], ['OPV', 3, 98], ['PCV', 3, 98], ['IPV', 1, 98],
  ['MCV', 1, 274], ['YF', 1, 274], ['TCV', 1, 274], ['MCV', 2, 456],
].map(([vaccine, dose, days]) => ({ vaccine, dose, days }));

export const byCode = (list, code) => list.find((x) => x.code === code);
