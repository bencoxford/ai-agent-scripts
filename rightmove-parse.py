#!/usr/bin/env python3
"""
Rightmove property parser — extracts listings from downloaded HTML pages
and scores them against criteria.
"""

import sys
import re
import json
from datetime import datetime

def fetch_rightmove(outcode_id, area_label, search_location, max_price=2400, min_beds=2, max_beds=2, radius=1.0):
    """Fetch Rightmove listings via curl."""
    import subprocess
    # Note: searchLocation and useLocationIdentifier=true are REQUIRED for the page to load correctly
    # Note: furnishTypes and dontShow params cause 404 - filter post-fetch instead
    url = (
        f"https://www.rightmove.co.uk/property-to-rent/find.html"
        f"?searchLocation={search_location}"
        f"&useLocationIdentifier=true"
        f"&locationIdentifier=OUTCODE%5E{outcode_id}"
        f"&rent=To+rent"
        f"&radius={radius}"
        f"&maxPrice={max_price}"
        f"&minBedrooms={min_beds}"
        f"&maxBedrooms={max_beds}"
        f"&_includeLetAgreed=on"
    )
    result = subprocess.run([
        'curl', '-s',
        '-H', 'User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        '-H', 'Accept-Language: en-GB,en;q=0.5',
        '-L', '--compressed',
        url
    ], capture_output=True, text=True)
    return result.stdout

def parse_listings(html, area_label):
    """Extract property listings from Rightmove Next.js page."""
    m = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', html, re.DOTALL)
    if not m:
        print(f"  WARNING: No __NEXT_DATA__ found for {area_label}")
        return []

    try:
        data = json.loads(m.group(1))
    except json.JSONDecodeError as e:
        print(f"  ERROR parsing JSON for {area_label}: {e}")
        return []

    page_props = data.get('props', {}).get('pageProps', {})
    search_results = page_props.get('searchResults', {})
    properties = search_results.get('properties', [])

    listings = []
    skipped = 0
    for prop in properties:
        listing = extract_property(prop, area_label)
        if not listing:
            continue
        
        # Post-fetch filters
        furnished = str(listing.get('furnished', '')).lower()
        prop_type = str(listing.get('property_type', '')).lower()
        
        # Must be furnished or part-furnished (unfurnished = skip)
        if furnished and 'unfurnished' in furnished and 'furnished' not in furnished.replace('unfurnished',''):
            skipped += 1
            continue
        
        # Skip non-flat types
        if prop_type and any(t in prop_type for t in ['house', 'bungalow', 'cottage', 'villa']):
            skipped += 1
            continue
            
        listings.append(listing)
    
    if skipped:
        print(f"  Filtered out {skipped} unfurnished/non-flat listings")

    return listings

def extract_property(prop, area):
    """Extract key fields from a property dict."""
    try:
        prop_id = prop.get('id', '')
        address = prop.get('displayAddress', 'Unknown address')
        price_info = prop.get('price', {})
        price = price_info.get('amount', 0)
        price_freq = price_info.get('frequency', 'monthly')
        bedrooms = prop.get('bedrooms', 0)
        bathrooms = prop.get('bathrooms', 0)
        property_type = prop.get('propertyType', '')
        furnished = prop.get('furnishedType', '')
        summary = prop.get('summary', '')
        added = prop.get('addedOrReduced', '')
        
        # Get feature list
        features = []
        for feat in prop.get('keyFeatureItems', []):
            features.append(feat.get('text', ''))
        
        # Get images count
        images = prop.get('propertyImages', {}).get('images', [])
        image_count = len(images)
        first_image = images[0].get('srcUrl', '') if images else ''
        
        # Build URL
        url = f"https://www.rightmove.co.uk/properties/{prop_id}" if prop_id else ''
        
        # Convert to monthly if weekly
        monthly_price = price
        if 'weekly' in str(price_freq).lower() or 'pw' in str(price_freq).lower():
            monthly_price = round(price * 52 / 12)

        return {
            'id': prop_id,
            'address': address,
            'area': area,
            'price_pcm': monthly_price,
            'bedrooms': bedrooms,
            'bathrooms': bathrooms,
            'property_type': property_type,
            'furnished': furnished,
            'summary': summary,
            'features': features,
            'added': added,
            'image_count': image_count,
            'first_image': first_image,
            'url': url,
        }
    except Exception as e:
        print(f"  Error extracting property: {e}")
        return None

def score_property(listing):
    """
    Score a listing out of 5 based on:
    - Core criteria match (washing machine, furnishing, price, beds)
    - Modern interior indicators
    - Space indicators
    - Extras (second bathroom, garden, parking)
    """
    score = 2.5  # Start at midpoint
    notes = []

    # Price (lower = better value)
    price = listing['price_pcm']
    if price <= 1800:
        score += 0.5
        notes.append("✅ Great value")
    elif price <= 2100:
        score += 0.3
        notes.append("✅ Good value")
    elif price <= 2400:
        score += 0.1
        notes.append("💰 At budget limit")

    # Bathrooms bonus
    baths = listing.get('bathrooms') or 1
    if baths >= 2:
        score += 0.5
        notes.append("✅ 2+ bathrooms")

    # Furnished status
    furnished = str(listing.get('furnished', '')).lower()
    if 'furnished' in furnished and 'part' not in furnished:
        score += 0.2
        notes.append("✅ Fully furnished")
    elif 'part' in furnished:
        score += 0.1
        notes.append("✅ Part furnished")

    # Modern interior keywords in summary/features
    text = (listing.get('summary', '') + ' ' + ' '.join(listing.get('features', []))).lower()
    modern_keywords = ['modern', 'contemporary', 'new', 'newly', 'renovated', 'refurbished', 
                       'stylish', 'open plan', 'open-plan', 'high spec', 'high-spec', 
                       'designer', 'luxury', 'sleek', 'bright', 'spacious', 'stunning']
    modern_hits = [kw for kw in modern_keywords if kw in text]
    if len(modern_hits) >= 3:
        score += 0.4
        notes.append(f"✅ Modern interior ({', '.join(modern_hits[:3])})")
    elif len(modern_hits) >= 1:
        score += 0.2
        notes.append(f"✅ Some modern features ({modern_hits[0]})")

    # Space indicators
    space_keywords = ['spacious', 'large', 'generous', 'huge', 'big', 'good size', 'double bedroom',
                      'open plan', 'reception', 'sq ft', 'sqft']
    space_hits = [kw for kw in space_keywords if kw in text]
    if len(space_hits) >= 2:
        score += 0.3
        notes.append("✅ Spacious")
    elif space_hits:
        score += 0.1

    # Washing machine
    if 'washing machine' in text or 'washer' in text or 'laundry' in text:
        score += 0.1
        notes.append("✅ Washing machine confirmed")

    # Extras
    if 'garden' in text or 'terrace' in text or 'balcon' in text:
        score += 0.2
        notes.append("🌿 Outdoor space")
    if 'parking' in text or 'garage' in text:
        score += 0.1
        notes.append("🚗 Parking")
    if 'concierge' in text or 'gym' in text or 'roof' in text:
        score += 0.1
        notes.append("⭐ Building amenities")

    # Image count (proxy for quality listing)
    if listing.get('image_count', 0) >= 10:
        score += 0.1

    # Cap at 5
    score = min(5.0, round(score * 2) / 2)  # Round to nearest 0.5
    
    return score, notes

def format_report(listings):
    """Format listings into a readable report."""
    if not listings:
        return "No listings found matching criteria."

    lines = []
    lines.append("=" * 70)
    lines.append("LONDON RENTAL SEARCH RESULTS")
    lines.append(f"Generated: {datetime.now().strftime('%d %B %Y, %H:%M')}")
    lines.append("Criteria: 2-bed flat | ≤£2,400/mo | Furnished | Bermondsey or Kentish Town (1mi radius)")
    lines.append("=" * 70)
    lines.append("")

    # Sort by score descending
    scored = []
    for l in listings:
        score, notes = score_property(l)
        scored.append((score, l, notes))
    scored.sort(key=lambda x: (-x[0], x[1]['price_pcm']))

    for rank, (score, listing, notes) in enumerate(scored, 1):
        stars = "⭐" * int(score) + ("½" if score % 1 >= 0.5 else "")
        lines.append(f"#{rank} — {listing['address']} [{listing['area']}]")
        lines.append(f"     Rating: {stars} ({score}/5)")
        lines.append(f"     Price:  £{listing['price_pcm']:,} pcm")
        lines.append(f"     Beds: {listing['bedrooms']} | Baths: {listing.get('bathrooms', '?')} | {listing.get('furnished', 'Unknown furnishing')}")
        if listing.get('summary'):
            lines.append(f"     {listing['summary'][:200]}...")
        if notes:
            lines.append(f"     Notes: {' | '.join(notes)}")
        lines.append(f"     Added: {listing.get('added', 'N/A')}")
        lines.append(f"     🔗 {listing['url']}")
        lines.append("")

    lines.append(f"Total results: {len(listings)} properties")
    return "\n".join(lines)

def main():
    print("🏠 Rightmove London Rental Scraper")
    print("Searching Bermondsey (SE1) and Kentish Town (NW5)...")
    print()

    all_listings = []

    # Bermondsey area — SE1 outcode (ID: 2309) + SE16 (ID: 2316) for broader coverage
    print("📍 Fetching Bermondsey (SE1)...")
    html_se1 = fetch_rightmove("2309", "SE1", "SE1")
    title_m = re.search(r'<title[^>]*>(.*?)</title>', html_se1)
    print(f"   Page: {title_m.group(1) if title_m else 'unknown'} ({len(html_se1)} bytes)")
    se1_listings = parse_listings(html_se1, "Bermondsey/SE1")
    print(f"   Found: {len(se1_listings)} listings")
    all_listings.extend(se1_listings)

    # Kentish Town area — NW5 outcode (ID: 1861)
    print("📍 Fetching Kentish Town (NW5)...")
    html_nw5 = fetch_rightmove("1861", "NW5", "NW5")
    title_m = re.search(r'<title[^>]*>(.*?)</title>', html_nw5)
    print(f"   Page: {title_m.group(1) if title_m else 'unknown'} ({len(html_nw5)} bytes)")
    nw5_listings = parse_listings(html_nw5, "Kentish Town/NW5")
    
    # Also fetch SE16 (Bermondsey/Rotherhithe) for more Bermondsey coverage
    print("📍 Fetching Bermondsey/Rotherhithe (SE16)...")
    html_se16 = fetch_rightmove("2316", "SE16", "SE16")
    title_m = re.search(r'<title[^>]*>(.*?)</title>', html_se16)
    print(f"   Page: {title_m.group(1) if title_m else 'unknown'} ({len(html_se16)} bytes)")
    se16_listings = parse_listings(html_se16, "Bermondsey/SE16")
    print(f"   Found: {len(se16_listings)} listings")
    all_listings.extend(se16_listings)
    print(f"   Found: {len(nw5_listings)} listings")
    all_listings.extend(nw5_listings)

    print()
    report = format_report(all_listings)
    print(report)

    # Save to file
    output_path = "/tmp/london-rentals-report.txt"
    with open(output_path, 'w') as f:
        f.write(report)
    print(f"\n💾 Report saved to {output_path}")

    return all_listings

if __name__ == '__main__':
    main()
