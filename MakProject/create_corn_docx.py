from docx import Document

# Create the document

doc = Document()

doc.add_heading('Corn Plantation in African Countries', 0)

doc.add_paragraph(
    'An overview of corn growing across the African continent, including major producers, cultivation practices, and key challenges.'
)

# Sections
sections = [
    ("Introduction", "Corn (maize) is a staple crop in many African countries, providing food security and income for smallholder farmers."),
    ("Major African Corn Producers", "Egypt, South Africa, Ethiopia, Nigeria, and Tanzania are among the leading corn producers in Africa."),
    ("Cultivation Practices", "Corn is typically planted during the rainy season, with sowing in the wettest months to ensure adequate moisture. Farmers use both traditional and modern techniques such as intercropping, organic fertilization, and improved seed varieties."),
    ("Challenges", "Pests, diseases, erratic rainfall, and limited access to inputs pose significant challenges to corn production."),
    ("Solutions and Innovations", "Extension services, drought-resistant hybrids, and improved irrigation methods are being promoted to increase yield and resilience."),
    ("Conclusion", "Sustaining and expanding corn production in Africa is vital for food security, economic development, and resilience against climate change.")
]

for title, text in sections:
    doc.add_heading(title, level=1)
    doc.add_paragraph(text)

# Save the document
output_path = 'corn_plantation.docx'
doc.save(output_path)
print(f'Saved {output_path}')
