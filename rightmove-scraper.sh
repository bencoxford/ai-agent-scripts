#!/bin/bash
# Rightmove property scraper
# Usage: ./rightmove-scraper.sh

OUTCODE_SE1="3085"    # SE1 (Bermondsey area)
OUTCODE_NW5="1271"    # NW5 (Kentish Town area)

BASE_URL="https://www.rightmove.co.uk/property-to-rent/find.html"
HEADERS='-H "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" -H "Accept: text/html,application/xhtml+xml" -H "Accept-Language: en-GB,en;q=0.9"'

fetch_listings() {
  local outcode=$1
  local label=$2
  echo "Fetching $label..."
  curl -s \
    -H "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" \
    -H "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" \
    -H "Accept-Language: en-GB,en;q=0.5" \
    -L --compressed \
    "${BASE_URL}?searchLocation=${label}&useLocationIdentifier=true&locationIdentifier=OUTCODE%5E${outcode}&rent=To+rent&radius=1.0&maxPrice=2400&minBedrooms=2&maxBedrooms=2&furnishTypes=furnished%2CpartFurnished&dontShow=sharedAccommodation%2CretirementHomes%2CstudentHomes&propertyTypes=flat"
}

fetch_listings "$OUTCODE_SE1" "SE1" > /tmp/rightmove_se1.html
fetch_listings "$OUTCODE_NW5" "NW5" > /tmp/rightmove_nw5.html

echo "Done. Files saved to /tmp/rightmove_se1.html and /tmp/rightmove_nw5.html"
