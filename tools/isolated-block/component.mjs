// Supply a reserved, host-controlled type to staticBlocks. Text is a React child, never markup.
export function isolatedTextModule(React, text) {
  if (typeof text !== 'string' || text.length > 2048) throw Error('invalid guest output')
  return {Component: ({block}) => React.createElement('output', {'data-block-id':block.id}, text)}
}
