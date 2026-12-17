import JSZip from 'jszip';

// SheetJS CE writes the data and workbook names, but drops fills, frozen panes and
// list validations. Only supplement the two sheets produced by makeWorkerTemplate.
const colors = {
  navy: '173657', white: 'FFFFFF', ink: '1E3448', teal: '126960',
  blue: 'EDF6FF', link: '134F84', pale: 'E5EDF4',
  yellow: 'FFF1D4', gold: 'F9DFAB', brown: '6D460D', required: '9D470B',
};

function templateStyles() {
  const fonts = [];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const formats = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  function idOf(entries, entry) {
    const index = entries.indexOf(entry);
    return index === -1 ? entries.push(entry) - 1 : index;
  }
  function style(bg, fg, { bold = false, left = false, wrap = false } = {}) {
    const fontId = idOf(fonts, `<font>${bold ? '<b/>' : ''}<sz val="10"/><color rgb="FF${fg}"/><name val="맑은 고딕"/></font>`);
    const fillId = idOf(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${bg}"/><bgColor indexed="64"/></patternFill></fill>`);
    // Text format preserves zeros in names, equipment codes and telephone numbers.
    return formats.push(`<xf numFmtId="49" fontId="${fontId}" fillId="${fillId}" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">`
      + `<alignment horizontal="${left ? 'left' : 'center'}" vertical="center" indent="${left ? 1 : 0}" wrapText="${wrap ? 1 : 0}"/></xf>`) - 1;
  }
  const c = colors;
  const ids = {
    input: style(c.white, c.ink, { left: true }),
    list: style(c.blue, c.link),
    header: style(c.navy, c.white, { bold: true }),
    example: style(c.yellow, c.brown),
    exampleName: style(c.gold, c.brown, { bold: true }),
    section: style(c.teal, c.white, { bold: true }),
    required: style(c.required, c.white, { bold: true }),
    label: style(c.pale, c.ink, { bold: true }),
    note: style(c.white, c.ink, { left: true, wrap: true }),
  };
  const edges = ['left', 'right', 'top', 'bottom'].map(side =>
    `<${side} style="thin"><color rgb="FFD5E1EB"/></${side}>`).join('');
  const xml = '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills>`
    + `<borders count="2"><border/><border>${edges}<diagonal/></border></borders>`
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${formats.length}">${formats.join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  return { ids, xml };
}

function listRules(validations, last) {
  const rules = Object.entries(validations).map(([col, { name, free }]) =>
    `<dataValidation type="list" allowBlank="1" showDropDown="0" errorStyle="stop" showErrorMessage="${free ? 0 : 1}"`
    + ` errorTitle="목록 선택" error="드롭다운 목록에서 값을 선택하세요." sqref="${col}2:${col}${last}"><formula1>${name}</formula1></dataValidation>`);
  return `<dataValidations count="${rules.length}">${rules.join('')}</dataValidations>`;
}

function guideStyle(ids, row, col) {
  if (row === 1) return ids.header;
  if (row === 14) return ({ A: ids.input, B: ids.list, C: ids.list, D: ids.example, E: ids.example, F: ids.required })[col];
  if (row === 15) return ids.section;
  if (row > 15) return ids.list;
  if (row === 2) return col === 'A' ? ids.exampleName : ids.example;
  if (col !== 'A') return ids.note;
  return row === 3 ? ids.required : ids.label;
}

export async function styleWorkerTemplate(bytes, validations, columnCount, firstInput, last) {
  const zip = await JSZip.loadAsync(bytes);
  const { ids, xml } = templateStyles();
  zip.file('xl/styles.xml', xml);
  const columns = Array.from({ length: columnCount }, (_, i) => String.fromCharCode(65 + i));
  const styles = columns.map(col => validations[col] ? ids.list : col === 'K' ? ids.label : ids.input);
  for (const number of [1, 2]) {
    const path = `xl/worksheets/sheet${number}.xml`;
    const source = await zip.file(path).async('string');
    const entry = number === 1;
    const pane = '<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/>';
    const views = `<sheetViews><sheetView workbookViewId="0" showGridLines="0">${entry ? pane : ''}</sheetView></sheetViews>`;
    let sheet = source.replace(/<sheetViews>.*?<\/sheetViews>/s, views)
      .replace(/<row r="(\d+)"[^>]*>(.*?)<\/row>/gs, (_, n, contents) => {
        const row = Number(n);
        const height = row === 1 ? 29 : entry ? 23 : 25;
        const cells = contents.replace(/<c r="([A-Z]+)(\d+)"(?: s="\d+")?/g, (match, col, index) => {
          const style = entry ? (row === 1 ? ids.header : col === 'A' ? ids.exampleName : ids.example)
            : guideStyle(ids, row, col);
          return `<c r="${col}${index}" s="${style}"`;
        });
        return `<row r="${n}" ht="${height}" customHeight="1">${cells}</row>`;
      });
    if (entry) {
      const inputs = [];
      for (let row = firstInput; row <= last; row++) {
        const cells = columns.map((col, i) => `<c r="${col}${row}" s="${styles[i]}" t="str"><v></v></c>`).join('');
        inputs.push(`<row r="${row}" ht="23" customHeight="1">${cells}</row>`);
      }
      sheet = sheet.replace('</sheetData>', inputs.join('') + '</sheetData>' + listRules(validations, last));
    }
    zip.file(path, sheet);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
