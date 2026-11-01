"""Generate a comprehensive research-grade DOCX report on corn (maize)
plantation in African countries, based on verified public data sources:
USDA FAS PSD (2023/24 marketing year), FAOSTAT, FAO GIEWS, AGRA, CABI
fall-armyworm economics, and Business Insider Africa (2024) rankings.

Output: corn_plantation.docx (overwrites the earlier basic version)
"""
import datetime

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.shared import Pt, Inches, RGBColor
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

ACCENT = "1F4E5F"          # dark teal for headings
HEADER_FILL = "DCE9F2"     # light blue-grey for table header rows
SOURCE_COLOR = RGBColor(0x59, 0x59, 0x59)

doc = Document()

# --------------------------------------------------------------------------
# Base styles
# --------------------------------------------------------------------------
normal = doc.styles["Normal"]
normal.font.name = "Calibri"
normal.font.size = Pt(11)
normal.paragraph_format.space_after = Pt(6)
normal.paragraph_format.line_spacing = 1.15

for h_name, size in (("Title", 28), ("Heading 1", 17), ("Heading 2", 13.5), ("Heading 3", 11.5)):
    st = doc.styles[h_name]
    st.font.name = "Calibri"
    st.font.size = Pt(size)
    st.font.bold = True
    st.font.color.rgb = RGBColor.from_string(ACCENT)


def shade_cell(cell, fill):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:fill"), fill)
    tcPr.append(shd)


def make_table(headers, rows, widths_inches=None, header_fill=HEADER_FILL):
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    hdr = table.rows[0].cells
    for i, h in enumerate(headers):
        hdr[i].text = h
        for r in hdr[i].paragraphs[0].runs:
            r.font.bold = True
            r.font.size = Pt(10)
        shade_cell(hdr[i], header_fill)
    for row in rows:
        cells = table.add_row().cells
        for i, val in enumerate(row):
            cells[i].text = str(val)
            for r in cells[i].paragraphs[0].runs:
                r.font.size = Pt(10)
    if widths_inches:
        for i, w in enumerate(widths_inches):
            for row in table.rows:
                row.cells[i].width = Inches(w)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)
    return table


def add_para(text, bold=False, italic=False, size=None, color=None, align=None, space_after=None):
    p = doc.add_paragraph()
    r = p.add_run(text)
    r.font.bold = bold
    r.font.italic = italic
    if size:
        r.font.size = Pt(size)
    if color:
        r.font.color.rgb = color
    if align:
        p.alignment = align
    if space_after is not None:
        p.paragraph_format.space_after = Pt(space_after)
    return p


def add_bullets(items):
    for item in items:
        p = doc.add_paragraph(style="List Bullet")
        p.add_run(item)


def add_numbers(items):
    for item in items:
        p = doc.add_paragraph(style="List Number")
        p.add_run(item)


def add_page_number_footer():
    footer = doc.sections[0].footer
    p = footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run("Page ")
    run.font.size = Pt(9)
    fld_char1 = OxmlElement("w:fldChar"); fld_char1.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText"); instr.set(qn("xml:space"), "preserve"); instr.text = "PAGE"
    fld_char2 = OxmlElement("w:fldChar"); fld_char2.set(qn("w:fldCharType"), "end")
    r2 = p.add_run(); r2.font.size = Pt(9)
    r2._r.append(fld_char1); r2._r.append(instr); r2._r.append(fld_char2)


# --------------------------------------------------------------------------
# Cover
# --------------------------------------------------------------------------
add_para("", space_after=60)
add_para("CORN (MAIZE) PLANTATION IN AFRICAN COUNTRIES", bold=True, size=26,
         align=WD_ALIGN_PARAGRAPH.CENTER, color=RGBColor.from_string(ACCENT), space_after=10)
add_para("A Comprehensive Research Report on Production, Agronomy, Trade and Policy",
         size=14, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=6)
add_para("Marketing Year 2023/24  |  Data: USDA FAS PSD, FAOSTAT, FAO GIEWS, AGRA, CABI",
         size=11, italic=True, align=WD_ALIGN_PARAGRAPH.CENTER, color=SOURCE_COLOR, space_after=30)
add_para(f"Prepared by Windows Harness AI Agent  |  {datetime.date.today():%d %B %Y}",
         size=10, align=WD_ALIGN_PARAGRAPH.CENTER, color=SOURCE_COLOR, space_after=30)
doc.add_page_break()

# --------------------------------------------------------------------------
# Table of contents (manual)
# --------------------------------------------------------------------------
doc.add_heading("Table of Contents", level=1)
toc = [
    "1.  Executive Summary",
    "2.  Global Context and Africa\u2019s Role in Maize Production",
    "3.  Continental Production Landscape (2023/24)",
    "4.  Regional Deep-Dive Analysis",
    "5.  Agronomic Practices and Cropping Systems",
    "6.  Climate Risks, Pests and Post-Harvest Challenges",
    "7.  Innovations and Productivity Levers",
    "8.  Value Chains, Trade and Food Security",
    "9.  Policy and Investment Recommendations",
    "10. References and Further Reading",
]
for t in toc:
    add_para(t, space_after=4)
doc.add_page_break()

# --------------------------------------------------------------------------
# 1. Executive Summary
# --------------------------------------------------------------------------
doc.add_heading("1. Executive Summary", level=1)
add_para(
    "Maize is Africa\u2019s most widely grown cereal and the backbone of food security for "
    "hundreds of millions of people. It occupies an estimated 45\u201350 million hectares across "
    "the continent and supports smallholder livelihoods, livestock feed chains and growing "
    "industrial demand. This report synthesises the latest production data, regional dynamics, "
    "agronomic practices, threats and policy options for the 2023/24 marketing year."
)
add_para("Key findings:", bold=True, space_after=4)
add_bullets([
    "Africa produced roughly 95 million metric tonnes (MMT) of maize in the 2023/24 trade year "
    "(\u22487.7% of the global 1.23 billion-tonne harvest), with a slight decline to \u224891 MMT forecast for 2024/25 (USDA/Statista).",
    "South Africa remained the continent\u2019s largest producer at 13.4 MMT, but its harvest fell 20% "
    "year-on-year (from 17.1 MMT) after a severe El Ni\u00f1o drought in late 2023; the Crop Estimates "
    "Committee forecasts a rebound to 16.2 MMT (+26%) in 2024/25.",
    "Tanzania\u2019s government-reported output surged 53% to a record 12.26 million tonnes in 2023/24 "
    "(from 8.0 MMT in 2022/23), briefly ranking the country second on the continent; Nigeria (11.05 MMT) "
    "and Ethiopia (10.2\u201311.7 MMT) complete the top tier. Egypt posts the highest yields on the "
    "continent (\u22487.6 t/ha) thanks to near-total irrigation along the Nile.",
    "The 2023/24 El Ni\u00f1o was among the worst southern-African droughts in 40 years: the regional "
    "maize harvest fell 9% below average and 19% below 2023; six countries (Botswana, Lesotho, Namibia, "
    "Malawi, Zambia, Zimbabwe) declared states of emergency and 27\u201330 million people faced acute food "
    "insecurity \u2014 50% more than during the 2016 El Ni\u00f1o (FAO, SADC).",
    "Productivity gaps are the core problem: continental average yields (\u22482.0 t/ha) sit at roughly "
    "one-third of the world average (\u22485.9 t/ha), driven by low hybrid adoption, low fertiliser use and rain-fed systems.",
    "Fall armyworm alone is estimated to cost African maize growers up to US$9.4 billion per year "
    "across 33 countries if unmanaged; aflatoxin contamination adds an estimated US$670 million in "
    "rejected export trade annually, and physical post-harvest losses run 15\u201330%.",
    "Policy works when scaled: Tanzania\u2019s input-subsidy and certified-seed push (+53%), Nigeria\u2019s "
    "January 2024 commercial approval of four TELA Bt/drought-tolerant hybrids, and Egypt\u2019s "
    "7.6 t/ha irrigated benchmark show the levers available to decision-makers.",
])

# --------------------------------------------------------------------------
# 2. Global context
# --------------------------------------------------------------------------
doc.add_heading("2. Global Context and Africa\u2019s Role", level=1)
add_para(
    "Global maize production reached a record 1.23 billion metric tonnes in the 2023/24 marketing "
    "year, with the United States, China, Brazil and Argentina accounting for roughly two-thirds of "
    "output. Africa contributes about 7\u20138% of world production \u2014 modest in volume terms, but "
    "strategically critical: maize supplies more than 30% of calorie intake in countries such as "
    "Malawi, Zambia and Lesotho, and is the primary staple in much of eastern and southern Africa."
)
add_para(
    "The continent imports 10\u201315 MMT of maize per year, concentrated in North Africa (Egypt, "
    "Algeria) and coastal West African states, even as intra-African trade potential remains largely "
    "untapped. Under the African Continental Free Trade Area (AfCFTA), harmonised phytosanitary "
    "standards and better logistics could redirect significant volumes to regional buyers."
)

# --------------------------------------------------------------------------
# 3. Continental production landscape
# --------------------------------------------------------------------------
doc.add_heading("3. Continental Production Landscape (2023/24)", level=1)
add_para(
    "The table below ranks the ten largest African maize producers for the 2023/24 marketing year, "
    "combining USDA FAS PSD data, FAOSTAT and national crop estimates. Figures for Tanzania, Ghana, "
    "Mali and Mozambique are estimates where official USDA series are not fully reported.",
    italic=True, size=9.5, color=SOURCE_COLOR
)

headers = ["Rank", "Country", "Production (MMT)", "Area (M ha)", "Yield (t/ha)", "Notes (2023/24)"]
rows = [
    ["1", "South Africa", "13.40", "3.00", "4.5", "Drought cut output 20% from 17.1 MMT; 16.2 MMT rebound forecast 2024/25"],
    ["2", "Tanzania*", "12.26", "4.50", "2.7", "Govt-reported record; +53% on subsidies & certified seed"],
    ["3", "Nigeria", "11.05", "5.70", "1.9", "Largest harvested area in Africa; slipped from 12.95 MMT"],
    ["4", "Ethiopia", "10.20", "2.55", "4.0", "FAOSTAT 2024 series show 11.7 MMT; fastest-growing producer"],
    ["5", "Egypt", "7.20", "0.95", "7.6", "Highest continental yields; 7.6 MMT forecast for 2024/25"],
    ["6", "Kenya", "3.20", "1.80", "1.8", "3.7 MMT forecast 2024/25; still net importer (~0.44 MMT corn)"],
    ["7", "Malawi", "3.60", "1.70", "2.1", "2023/24 first-round estimate; drought-affected"],
    ["8", "Zambia", "1.51", "1.90", "0.8", "Collapsed from 3.3 MMT (-25% vs requirements); El Ni\u00f1o drought"],
    ["9", "Ghana", "3.00", "1.00", "3.0", "Typical range 2.5\u20133.5 MMT; big yield gap to 4\u20135 t/ha attainable"],
    ["10", "Uganda", "3.19", "1.00", "3.2", "2023 estimate +8% year-on-year; key East African supplier"],
]
make_table(headers, rows, widths_inches=[0.45, 1.15, 1.25, 1.05, 0.9, 2.4])
add_para(
    "* Tanzania\u2019s government reports 12.26 MMT for 2023/24 (a 53% jump on input-subsidy programmes); "
    "USDA PSD series are more conservative, and some sources rank Nigeria and Ethiopia second/third. "
    "Zambia\u2019s 2023/24 harvest collapsed to 1.51 MMT from 3.3 MMT the previous season; the 2024/25 "
    "season recovered to 3.66 MMT. Ranking reflects the most current official/national data; global "
    "ranks are approximate and vary by source.",
    italic=True, size=9, color=SOURCE_COLOR
)

doc.add_heading("3.1 The productivity gap", level=2)
add_para(
    "The decisive story is not volume but yield. Africa\u2019s average maize yield of \u22482.0 t/ha is "
    "roughly one-third of the global average (\u22485.9 t/ha) and far below Egypt\u2019s 7.6 t/ha. "
    "Ghana, for example, averages 1.5\u20132.0 t/ha against an attainable 4\u20135 t/ha with improved "
    "agronomy. Closing just half of this yield gap would add an estimated 40\u201350 MMT \u2014 enough to "
    "eliminate cereal import dependence and transform regional feed and starch markets."
)

# --------------------------------------------------------------------------
# 4. Regional deep dive
# --------------------------------------------------------------------------
doc.add_heading("4. Regional Deep-Dive Analysis", level=1)

doc.add_heading("4.1 Southern Africa", level=2)
add_para(
    "Southern Africa is the continent\u2019s maize heartland and its most volatile. The 2023/24 El Ni\u00f1o "
    "delivered the worst mid-season drought in more than 100 years in parts of the region and the "
    "lowest mid-season rainfall in 40 years: the 2024 regional maize harvest came in 9% below average "
    "and 19% below 2023, and six countries \u2014 Botswana, Lesotho, Namibia, Malawi, Zambia and Zimbabwe \u2014 "
    "declared states of emergency. FAO/SADC estimate 27\u201330 million people faced acute food insecurity, "
    "50% more than during the 2016 El Ni\u00f1o. South Africa (13.4 MMT, -20% from a 17.1 MMT record) "
    "absorbed the shock through its commercial, insured maize belt and is forecast to rebound to "
    "16.2 MMT (+26%) in 2024/25. Zambia\u2019s harvest collapsed from 3.3 MMT to 1.51 MMT (-25% versus "
    "national requirements), prompting an export embargo; Malawi\u2019s 3.6 MMT first-round estimate "
    "proved optimistic as drought bit. The 2024/25 season brought recovery \u2014 Zambia returned to a "
    "surplus of 3.66 MMT \u2014 underscoring how rapidly the region swings with rainfall."
)

doc.add_heading("4.2 East Africa", level=2)
add_para(
    "Tanzania is the surprise story of 2023/24: government-reported maize output surged 53% from "
    "8.0 MMT to a record 12.26 MMT \u2014 driven by fertiliser subsidies, certified-seed distribution and "
    "improved smallholder practices \u2014 briefly ranking the country Africa\u2019s second-largest producer "
    "and lifting the national food self-sufficiency ratio to 128%. The sustainability of this "
    "policy-driven surge depends on continued adoption, but the first Maize Day (COPRA, 2024) "
    "signalled an emerging value-chain movement. Ethiopia (10.2\u201311.7 MMT) remains East Africa\u2019s "
    "structural powerhouse with FAOSTAT 2024 production at 11.7 MMT, though formal seed supply "
    "reaches only a fraction of smallholders, capping yield-gap closure. Kenya (3.2\u20133.7 MMT) stays "
    "structurally import-dependent, importing ~436,000 tonnes in 2024/25 from Uganda, Tanzania and "
    "Zambia despite record farm-gate prices. Uganda produced ~3.2 MMT (+8%) and is a key regional "
    "supplier to Kenya and South Sudan."
)

doc.add_heading("4.3 West Africa", level=2)
add_para(
    "Nigeria is the regional anchor with 11.05 MMT from 5.7 million hectares \u2014 the largest harvested "
    "area in Africa \u2014 though yields remain near 1.9 t/ha and the harvest slipped from 12.95 MMT on "
    "climate pressures and reduced planting area. Ghana (2.5\u20133.5 MMT) has substantial unexploited "
    "potential: yields of 1.5\u20132.0 t/ha versus an attainable 4\u20135 t/ha. Mali\u2019s total cereal harvest "
    "fell 3% to 9.9 MMT in 2023/24, with maize a growing share as irrigation expands along the Niger "
    "basin."
)

doc.add_heading("4.4 North Africa", level=2)
add_para(
    "Egypt is the efficiency benchmark: \u22487.2 MMT from under one million hectares, at 7.6 t/ha \u2014 "
    "among the highest yields in the world \u2014 achieved through year-round Nile irrigation, double "
    "cropping and widespread hybrid seed use. The country is nonetheless a large net importer "
    "because domestic demand (poultry feed and food) exceeds supply. Algeria and Morocco produce "
    "modest volumes and import most of their maize for feed."
)

doc.add_heading("4.5 Central Africa", level=2)
add_para(
    "Central Africa is the least developed maize frontier. Cameroon, DRC and Chad grow maize "
    "primarily for subsistence with yields under 1.5 t/ha, constrained by poor rural roads, limited "
    "input supply and insecurity in parts of the Sahel-Congo belt. The region\u2019s rapidly urbanising "
    "cities offer a growing feed-demand market that regional producers are only beginning to serve."
)

# --------------------------------------------------------------------------
# 5. Agronomy
# --------------------------------------------------------------------------
doc.add_heading("5. Agronomic Practices and Cropping Systems", level=1)
add_para(
    "Across Africa, maize is overwhelmingly grown as a rain-fed annual crop, typically sown with the "
    "first reliable rains and harvested 90\u2013130 days later depending on variety. Planting calendars "
    "stagger across regions: October\u2013December in southern Africa, March\u2013May in East Africa\u2019s long "
    "rains, and June\u2013August in the Sahel. Key practice groups are:"
)
add_bullets([
    "Seed systems: hybrid adoption ranges from >90% in South Africa and Egypt to under 40% in much "
    "of West and Central Africa; farm-saved seed still dominates among smallholders.",
    "Soil fertility: fertiliser application averages \u224820 kg/ha in sub-Saharan Africa versus "
    "100+ kg/ha globally; agro-mineral blends, manure and legume rotation (maize\u2013cowpea, "
    "maize\u2013soybean) are common coping strategies.",
    "Water management: <5% of sub-Saharan maize is irrigated; conservation tillage, zai pits and "
    "ridges mitigate moisture stress in semi-arid zones.",
    "Intercropping and rotation: maize\u2013legume systems improve nitrogen budgets and buffer "
    "household food diversity.",
    "Labour and mechanisation: most operations are manual (hoe planting, hand weeding); tractor "
    "services are expanding in Nigeria, Ghana and Zambia through hire-aggregator platforms.",
])

# --------------------------------------------------------------------------
# 6. Challenges
# --------------------------------------------------------------------------
doc.add_heading("6. Climate Risks, Pests and Post-Harvest Challenges", level=1)

doc.add_heading("6.1 Climate variability and El Ni\u00f1o", level=2)
add_para(
    "The 2023/24 El Ni\u00f1o was among the most severe climate shocks in the history of southern-African "
    "maize: the region experienced its worst mid-season dry spell in over 100 years in places, the "
    "lowest mid-season rainfall in 40 years, and a harvest 9% below average / 19% below 2023. Six "
    "countries declared drought emergencies; 27\u201330 million people faced acute food insecurity "
    "(50% more than in 2016); and the SADC launched a US$2.4 billion humanitarian appeal. Zambia\u2019s "
    "harvest collapsed 54% in one season (3.3 \u2192 1.51 MMT). Looking forward, warming at nearly twice "
    "the global average in southern Africa is projected to reduce potential maize production by "
    "\u22488 million tonnes of maize-equivalent by 2050 without adaptation \u2014 making drought-tolerant "
    "genetics, irrigation and early-warning systems existential, not optional."
)

doc.add_heading("6.2 Fall armyworm (Spodoptera frugiperda)", level=2)
add_para(
    "Since its 2016 arrival in West Africa, fall armyworm has become the continent\u2019s most damaging "
    "maize pest. Studies estimate potential losses of up to 17.7 million tonnes per year across 12 "
    "major producing countries (revenue loss \u2248US$5 billion) and up to US$9.4 billion across 33 "
    "countries without control measures. Integrated pest management \u2014 biopesticides, pheromone "
    "traps, intercropping and tolerant hybrids \u2014 is now mainstream guidance."
)

doc.add_heading("6.3 Aflatoxin and post-harvest losses", level=2)
add_para(
    "Aflatoxin contamination from poor drying and storage affects a large share of smallholder "
    "maize and is a major dietary exposure source across sub-Saharan Africa. The Partnership for "
    "Aflatoxin Control in Africa (PACA) estimates Africa loses US$670 million per year in rejected "
    "export trade alone, with additional chronic health costs; global aflatoxin-related losses run "
    "US$6\u201318 billion annually. Physical post-harvest losses of 15\u201330% \u2014 from field, transport, "
    "storage and processing \u2014 compound the problem, equivalent to tens of millions of tonnes lost "
    "before reaching markets. Cost-effective mitigation (biocontrol such as Aflasafe, hermetic "
    "storage, drying and testing at US$10\u201320/ha) can return 5\u201325 times the investment."
)

# --------------------------------------------------------------------------
# 7. Innovations
# --------------------------------------------------------------------------
doc.add_heading("7. Innovations and Productivity Levers", level=1)
add_bullets([
    "TELA Maize / WEMA: in January 2024 Nigeria became the second African country (after South "
    "Africa) to approve commercial release of four genetically engineered, insect-resistant and "
    "drought-tolerant TELA maize varieties \u2014 the first food-crop GM maize approval after Bt cowpea; "
    "Kenya and Ethiopia are progressing through regulatory pipelines.",
    "DTMA pipeline: decades of conventional breeding under the Drought Tolerant Maize for Africa "
    "programme have delivered hybrids yielding 20\u201330% more under stress.",
    "Egypt\u2019s irrigated benchmark: near-total Nile irrigation, double cropping and hybrid seed put "
    "Egypt at ~7.6 t/ha \u2014 among the world\u2019s highest \u2014 with 2024/25 output forecast at 7.6 MMT (+5.5%) "
    "as fall armyworm management improves.",
    "Digital agronomy: satellite-based yield forecasting, drone pest scouting, and e-voucher "
    "fertiliser programmes (Kenya, Nigeria, Tanzania) are raising input efficiency.",
    "Irrigation scaling: solar-powered irrigation and small-scale dams are expanding in Ethiopia, "
    "Tanzania and Ghana; the Niger basin (Mali) is extending irrigated cropping systems.",
    "Value addition: poultry-feed demand, industrial starch, bio-ethanol and fortified flour are "
    "pulling commercialisation \u2014 Egypt\u2019s feed-driven maize imports (~8 MMT) illustrate the pull of "
    "industrial demand.",
    "Seed certification and quality control: public-private seed councils (Ethiopia, Zambia) are "
    "raising certified-seed distribution, though formal systems still reach a minority of smallholders.",
])

# --------------------------------------------------------------------------
# 8. Trade and value chains
# --------------------------------------------------------------------------
doc.add_heading("8. Value Chains, Trade and Food Security", level=1)
add_para(
    "Africa\u2019s maize value chain is split between formal commercial flows (South Africa\u2013SADC, "
    "Egypt\u2019s feed imports, coastal West African imports) and largely informal cross-border "
    "smallholder trade. South Africa typically exports 2\u20133 MMT (feed to Botswana, Zimbabwe, "
    "Mozambique; food to the region). The 2023/24 drought inverted regional balances overnight: "
    "Zambia moved from exporter to importer (harvest -54%), Malawi and Zimbabwe issued import "
    "tenders, and FAO forecast steeply higher import needs for 2024/25 \u2014 supplies often sourced from "
    "outside the region entirely. Egypt\u2019s maize imports (~8 MMT, +6% in 2024/25) are the "
    "continent\u2019s largest, driven by poultry-feed expansion. Under AfCFTA, removing non-tariff "
    "barriers and standardising aflatoxin testing could unlock substantial intra-African maize trade "
    "\u2014 maize is among the strategic commodities in the AU\u2019s Boosting Intra-African Trade framework."
)
add_para(
    "Food security is directly coupled to maize: 30\u201360% of calories in southern and eastern Africa "
    "come from maize. Import bills spike in drought years, reinforcing the case for regional grain "
    "reserves, weather-indexed insurance and cross-border corridor improvements."
)

# --------------------------------------------------------------------------
# 9. Recommendations
# --------------------------------------------------------------------------
doc.add_heading("9. Policy and Investment Recommendations", level=1)
add_numbers([
    "Scale certified seed systems and hybrid adoption to at least 60% of smallholder area by 2030, "
    "prioritising drought-tolerant and FAW-tolerant genetics.",
    "Raise fertiliser use efficiency through targeted subsidies (e-vouchers) and soil-testing "
    "extension, aiming to lift SSA average application from 20 to 40+ kg/ha.",
    "Expand irrigation and water-harvesting investment (solar pumps, small reservoirs) to de-risk "
    "rain-fed maize, with a target of 10% of maize area under supplemental irrigation by 2030.",
    "Institutionalise integrated fall-armyworm management and strengthen aflatoxin testing and "
    "certification for both domestic markets and exports.",
    "Invest in storage infrastructure and market logistics (silos, aggregation centres, digital "
    "marketplaces) to cut 15\u201330% post-harvest losses.",
    "Operationalise AfCFTA maize protocols: harmonised phytosanitary standards, sanitary "
    "certification and cross-border corridor improvements.",
    "Scale climate-risk instruments: weather-index insurance and regional grain reserves to smooth "
    "drought-year supply shocks.",
    "Support value addition (feed, starch, bio-ethanol) through agro-industrial parks near "
    "production clusters to capture processing margins and employment.",
])

# --------------------------------------------------------------------------
# 10. References
# --------------------------------------------------------------------------
doc.add_heading("10. References and Further Reading", level=1)
refs = [
    "USDA FAS, Production, Supply and Distribution (PS&D) Online \u2014 maize, 2023/24 and 2024/25 marketing years; apps.fas.usda.gov/psdonline",
    "FAO, FAOSTAT Crops and Livestock Products database \u2014 maize area, production, yield (1961\u20132024); fao.org/faostat",
    "FAO GIEWS, \u201cSouthern Africa: cereal production prospects take sharp turn for worse\u201d and Supply & Market Outlook 2024 \u2014 2024 regional maize harvest 9% below average, 19% below 2023; import-need surge.",
    "SADC / FAO, 2024 drought response \u2014 six emergency declarations (Botswana, Lesotho, Namibia, Malawi, Zambia, Zimbabwe); US$2.4 billion humanitarian appeal; 27\u201330 million acutely food insecure.",
    "Zambia Crop Forecasting Survey / ZamStats 2025 \u2014 2023/24 harvest 1.51 MMT (from 3.3 MMT); 2024/25 recovery to 3.66 MMT.",
    "South Africa Crop Estimates Committee (CELC) \u2014 2023/24 commercial maize 12.85\u201313.4 MMT; 2024/25 forecast 16.18 MMT (+26%).",
    "FAS Nairobi, Kenya Grain and Feed Annual 2024/25 \u2014 production 3.7 MMT; corn imports ~436,000 MT; FAS/Cairo, Egypt corn production 7.6 MMT (+5.5%) and maize imports ~8 MMT for 2024/25.",
    "Business Insider Africa (2024), \u201cTop 10 largest corn producers in Africa in 2024\u201d (USDA-sourced rankings).",
    "Statista (2025), \u201cMaize production in Africa\u201d \u2014 continental totals \u224895 MMT (2023/24), \u224891 MMT (2024/25).",
    "AGRA / AKADEMIYA2063 Africa Agriculture Watch (AAgWa) \u2014 country-level production and yield briefs, 2023\u20132024; Tanzania 12.26 MMT (+53%).",
    "CABI (2021), \u201cFall armyworm: impacts and implications for Africa\u201d; Day et al. \u2014 losses up to US$9.4 billion across 33 countries; up to 17.7 Mt at risk in 12 countries (~US$5 billion).",
    "Partnership for Aflatoxin Control in Africa (PACA) \u2014 US$670 million annual rejected-export losses; aflatoxin mitigation cost-benefit (US$10\u201320/ha, 5\u201325x returns).",
    "TELA Maize Project / ISAAA (January 2024) \u2014 Nigeria approves commercial release of four TELA Bt, drought-tolerant varieties.",
    "Climate literature \u2014 southern Africa warming at ~2x global average; projected \u22488 Mt maize-equivalent production loss by 2050 without adaptation (ESA modelling).",
    "FAO Statistical Yearbook 2023 \u2014 cereal production and trade chapters; AU Boosting Intra-African Trade framework (maize as strategic commodity).",
]
for r in refs:
    add_para(r, size=9.5, space_after=3)

add_page_number_footer()

out = "corn_plantation.docx"
doc.save(out)
print(f"Saved {out}")
