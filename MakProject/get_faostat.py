import requests

# Define query parameters for maize production (P013) and yield (P064?) across Africa
# We'll use FAOSTAT API v2 for dataset P013 (Crops - Production)
# According to FAOSTAT documentation, area harvested codes: P620 (Area harvested), production: P013.

# Make request for production data in 2023 for African countries
url = 'https://fenixservices.fao.org/faostat/api/v2/en/FAOSTAT/P013'
params = {
    'format': 'json',
    'item': 'Maize',
    'area': 'African countries',
    'year': '2023',
    'format': 'json'
}
print('Fetching production data...')
try:
    r = requests.get(url, params=params, timeout=10)
    r.raise_for_status()
    data = r.json()
    print('Production data fetched:', len(data.get('data', [])))
except Exception as e:
    print('Error fetching production data:', e)

# Similarly fetch yield data dataset P064 (Crops - Yield)
yield_url = 'https://fenixservices.fao.org/faostat/api/v2/en/FAOSTAT/P064'
params = {
    'format': 'json',
    'item': 'Maize',
    'area': 'African countries',
    'year': '2023',
    'format': 'json'
}
print('Fetching yield data...')
try:
    ry = requests.get(yield_url, params=params, timeout=10)
    ry.raise_for_status()
    yield_data = ry.json()
    print('Yield data fetched:', len(yield_data.get('data', [])))
except Exception as e:
    print('Error fetching yield data:', e)