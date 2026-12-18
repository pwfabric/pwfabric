// Narrow numeric ABI. Exactly one exported (i32) -> i32 function, no
// imports, tables, data, globals, start section, calls, memory or branches.
// Reject all other encodings before handing any bytes to WebAssembly.
const prefix = Buffer.from('0061736d0100000001060160017f017f030201000707010372756e00000a','hex')
export function compileNumericWasm(source) {
  const bytes = Buffer.from(source,'base64')
  const i = prefix.length
  if (source !== bytes.toString('base64') || bytes.length > 120 ||
    !bytes.subarray(0,i).equals(prefix) || bytes[i] !== bytes.length-i-1 ||
    bytes[i+1] !== 1 || bytes[i+2] !== bytes.length-i-3 ||
    bytes[i+3] !== 0 || bytes.at(-1) !== 11) throw Error('invalid numeric module')
  for (let j=i+4; j<bytes.length-1; j++) {
    const op = bytes[j]
    if (op === 0x20 && bytes[j+1] === 0) j++
    else if (op === 0x41 && bytes[j+1] < 0x80) j++
    else if (![0x6a,0x6b,0x6c,0x71,0x72,0x73].includes(op)) throw Error('unsupported instruction')
  }
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes))
  return input => {
    if (!Number.isInteger(input.x) || (input.x|0) !== input.x) throw Error('invalid i32')
    return {kind:'value',fields:{result:instance.exports.run(input.x)}}
  }
}
