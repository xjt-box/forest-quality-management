-- Apply the client-report table rules to Pandoc tables.
-- Fixed column widths make compact tables occupy the page naturally; wide
-- tables are rendered on a landscape page so every field remains readable.

local function plain_text(inlines)
  if not inlines then return '' end
  return pandoc.utils.stringify(inlines)
end

local function header_text(table)
  local row = table.head and table.head.rows and table.head.rows[1]
  if not row then return {} end
  local values = {}
  for _, cell in ipairs(row.cells or {}) do
    values[#values + 1] = plain_text(cell.contents)
  end
  return values
end

local function widths_for(headers)
  local count = #headers
  local weights = {}
  if count == 2 then
    weights = {0.28, 0.72}
  elseif count == 3 then
    weights = {0.25, 0.25, 0.50}
  elseif count == 4 then
    weights = {0.20, 0.20, 0.42, 0.18}
  else
    for index = 1, count do weights[index] = 1 / count end
  end
  for index, header in ipairs(headers) do
    if header:match('编号') or header:match('序号') or header:match('小班号') then
      weights[index] = math.min(weights[index], 0.10)
    elseif header:match('说明') or header:match('依据') or header:match('来源') or header:match('用途') or header:match('控制') then
      weights[index] = math.max(weights[index], 0.22)
    end
  end
  local total = 0
  for _, value in ipairs(weights) do total = total + value end
  for index, value in ipairs(weights) do weights[index] = value / total end
  return weights
end

function Table(table)
  local headers = header_text(table)
  local widths = widths_for(headers)
  for index, spec in ipairs(table.colspecs or {}) do
    local alignment = spec[1]
    table.colspecs[index] = {alignment, widths[index] or (1 / #table.colspecs)}
  end
  return table
end

-- pdflscape starts a new page. Keep the heading with a wide table so an
-- appendix title never appears alone on the preceding portrait page.
function Pandoc(doc)
  local output = {}
  for _, block in ipairs(doc.blocks) do
    if block.t == 'Table' and #(block.colspecs or {}) >= 6 then
      local heading = nil
      if #output > 0 and output[#output].t == 'Header' then
        heading = table.remove(output)
      end
      output[#output + 1] = pandoc.RawBlock('latex', '\\begin{landscape}\\thispagestyle{landscape-report}')
      if heading then output[#output + 1] = heading end
      output[#output + 1] = block
      output[#output + 1] = pandoc.RawBlock('latex', '\\end{landscape}')
    else
      output[#output + 1] = block
    end
  end
  doc.blocks = output
  return doc
end
