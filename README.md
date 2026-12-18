# RouteWise -- Intelligent Weather-Aware Truck Routing Platform

**Smarter Routes. Safer Journeys.**

RouteWise is a full-stack prototype that helps dispatchers compare route
alternatives using forecast weather conditions, cargo-load risk rules,
and estimated journey costs. It combines route planning,
checkpoint-level weather intelligence, a live map, fleet configuration,
road alerts, fuel-stop discovery, and fuel/toll expense estimates in one
workspace.

> **Project status:** Internship assessment prototype. Route, weather,
> toll, and cost outputs are estimates and should be verified before
> operational use.

## Table of Contents

-   [Key Features](#key-features)
-   [Technology Stack](#technology-stack)
-   [Architecture](#architecture)
-   [Getting Started](#getting-started)
-   [Environment Variables](#environment-variables)
-   [Running the Application](#running-the-application)
-   [How It Works](#how-it-works)
-   [Risk Assessment Rules](#risk-assessment-rules)
-   [Fuel and Toll Estimates](#fuel-and-toll-estimates)
-   [API Overview](#api-overview)
-   [Project Structure](#project-structure)
-   [Limitations and Assumptions](#limitations-and-assumptions)
-   [Security Notes](#security-notes)

## Key Features

### Route Planning

-   Enter origin, destination, departure date/time, and cargo load
    weight.
-   Geoapify-powered address autocomplete.
-   Generate and compare alternative driving routes using Google Routes
    API.
-   Configure weather checkpoint sampling intervals (10, 25, or 50
    miles).
-   View route distance, duration, checkpoints, and recommendation.

### Weather Intelligence

-   Retrieve forecast data from Open-Meteo for route checkpoints.
-   Estimate checkpoint arrival times and associate forecast conditions
    with those times.
-   Inspect hourly forecast conditions over an available 48-hour window.
-   View checkpoint weather details and risk-coloured route segments on
    Google Maps.

### Weather Risk Assessment

-   Evaluate wind, rain, and snow conditions against configurable
    assessment thresholds.
-   Apply additional cargo-load rules to wind risk.
-   Summarise route risk and rank alternatives using the assessment
    priority rules.

### Fleet / Truck Profile

-   Store vehicle type, registration, load weight, payload capacity,
    dimensions, fuel tank capacity, mileage, and diesel price.
-   Persist the profile locally in the browser.
-   Use the configured load weight in route risk assessment and
    mileage/fuel price in trip cost estimates.

### Road Alerts

-   Display weather-related checkpoint alerts for the selected route.
-   Separate weather-derived alerts from live incident, road-closure,
    and construction feeds.

### Fuel Stops

-   Discover mapped fuel stations near sampled points along the selected
    route.
-   Open directions to discovered stations.

### Fuel & Toll Expense

-   Estimate fuel required and fuel expense from route distance, truck
    mileage, and diesel price.
-   Discover mapped toll booths / gantries using OpenStreetMap data.
-   Estimate toll expense using an editable per-plaza assumption.
-   Compare expense estimates by selected route.

### Settings

-   Configure the default checkpoint interval.
-   Toggle the notification indicator and demo risk preference.
-   Switch between light and dark themes.
-   Store preferences in the browser.

## Technology Stack

  -----------------------------------------------------------------------
  Layer                               Technology
  ----------------------------------- -----------------------------------
  Frontend                            React, Vite, JavaScript

  UI / Maps                           Google Maps JavaScript API

  Address autocomplete                Geoapify

  Backend                             Python, Django, Django REST
                                      Framework

  Routing                             Google Routes API

  Weather                             Open-Meteo Forecast API

  Geospatial toll / fuel discovery    OpenStreetMap data via Overpass API

  Local persistence                   Browser `localStorage`; Django
                                      SQLite default
  -----------------------------------------------------------------------

## Architecture

``` text
React + Vite frontend
        |
        | HTTP requests
        v
Django REST backend
        |
        +--> Google Routes API
        |       Route alternatives and encoded route geometry
        |
        +--> Polyline / checkpoint services
        |       Checkpoint coordinates and estimated arrival times
        |
        +--> Open-Meteo API
        |       Weather forecasts at route checkpoints
        |
        +--> Weather risk and recommendation services
                Risk levels, route summaries, recommended route

Frontend integrations:
- Google Maps JavaScript API: map display and route visualisation
- Geoapify: origin / destination autocomplete
- OpenStreetMap Overpass API: mapped fuel and toll point discovery
```

## Getting Started

### Prerequisites

Install the following before running the project:

-   Python 3.10 or later (the project was developed and tested with
    Python 3.14).
-   Node.js and npm.
-   Google Cloud project with the required Maps APIs enabled and a valid
    API key.
-   Geoapify API key for address autocomplete.
-   Internet access for external routing, weather, map, geocoding, and
    OpenStreetMap services.

### 1. Clone the repository

``` bash
git clone <YOUR_GITHUB_REPOSITORY_URL>
cd RouteWise
```

### 2. Set up the backend

``` powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

If PowerShell blocks activation, use the appropriate Python executable
directly or adjust the local execution policy for your environment.

Create `backend/.env` and configure the backend variables described
below.

Run migrations:

``` powershell
python manage.py migrate
```

### 3. Set up the frontend

Open a second terminal:

``` powershell
cd frontend
npm install
```

Create `frontend/.env` and configure the frontend variables described
below.

## Environment Variables

Do not commit real API keys. Use local `.env` files and keep them
excluded from Git.

### `backend/.env`

``` env
GOOGLE_MAPS_API_KEY=YOUR_GOOGLE_ROUTES_API_KEY
```

The backend uses this key for Google Routes API requests. If your local
settings define additional variables, retain those as required by your
configuration.

### `frontend/.env`

``` env
VITE_GOOGLE_MAPS_API_KEY=YOUR_GOOGLE_MAPS_JAVASCRIPT_API_KEY
VITE_GEOAPIFY_API_KEY=YOUR_GEOAPIFY_API_KEY
```

-   `VITE_GOOGLE_MAPS_API_KEY` is used by the browser to load Google
    Maps.
-   `VITE_GEOAPIFY_API_KEY` is used for address autocomplete.

After changing a Vite environment file, restart the frontend development
server.

## Running the Application

Run the backend and frontend in separate terminals.

### Backend

``` powershell
cd backend
.\venv\Scripts\Activate.ps1
python manage.py runserver
```

Backend default address:

``` text
http://127.0.0.1:8000
```

Health check:

``` text
http://127.0.0.1:8000/api/health/
```

### Frontend

``` powershell
cd frontend
npm run dev
```

Frontend default address:

``` text
http://localhost:5173
```

Open the frontend URL in your browser.

## How It Works

1.  The dispatcher enters the origin, destination, departure time, and
    load weight.
2.  The frontend sends the trip request to the Django API.
3.  The backend requests alternative driving routes from Google Routes
    API.
4.  Route geometry is decoded and sampled at the selected checkpoint
    interval.
5.  Estimated checkpoint arrival times are calculated from route
    distance and duration.
6.  Open-Meteo forecast data is retrieved for checkpoint coordinates and
    relevant forecast times.
7.  Weather risk is evaluated at each checkpoint, including cargo-load
    wind rules.
8.  Route summaries are compared and a recommended alternative is
    returned.
9.  The frontend displays route alternatives, checkpoint markers,
    weather details, forecast controls, and risk-coloured route
    segments.
10. Fuel and toll expense estimates can be reviewed for a selected
    route.

## Risk Assessment Rules

The prototype uses the following thresholds from the assessment
specification.

### Wind speed

  Risk               Wind speed
  ----------- -----------------
  Low              Below 25 mph
  Moderate           25--34 mph
  High               35--44 mph
  Severe             45--54 mph
  No Travel     55 mph or above

### Rain

  Risk            Rain threshold
  ----------- ------------------
  Low           Below 0.10 in/hr
  Moderate      0.10--0.25 in/hr
  High          0.25--0.50 in/hr
  Severe        0.50--1.00 in/hr
  No Travel     Above 1.00 in/hr

### Snow

  Risk           Snow threshold
  ----------- -----------------
  Low           Below 0.5 in/hr
  Moderate       0.5--1.0 in/hr
  High           1.0--2.0 in/hr
  Severe         2.0--3.0 in/hr
  No Travel     Above 3.0 in/hr

### Cargo-load rules

-   Wind at or above 55 mph results in No Travel for every load.
-   Wind from 45--54 mph results in No Travel when load weight is above
    30,000 lb.
-   Wind from 35--44 mph is escalated to Severe when load weight is
    above 40,000 lb.

### Route recommendation priority

Routes are compared in this order:

1.  Fewest Severe-or-worse miles.
2.  Fewest High-risk miles.
3.  Lowest average risk.
4.  Shortest travel time.

No Travel conditions are treated conservatively as Severe-or-worse for
route comparison. Weather-unavailable sections should be treated as
unknown rather than assumed safe.

## Fuel and Toll Estimates

### Fuel

Fuel consumption is estimated as:

``` text
Estimated fuel (litres) = Route distance (km) / Truck mileage (km per litre)

Estimated fuel cost = Estimated fuel (litres) × Diesel price (₹ per litre)
```

Mileage and diesel price are configured in Truck Profile. The estimate
assumes a constant average mileage and does not dynamically model
terrain, traffic, idling, vehicle condition, or changing load.

### Toll discovery

Mapped toll booths and gantries are queried from OpenStreetMap using the
Overpass API. The application displays mapped toll points in route order
and applies an editable assumed charge per plaza.

**Toll costs are indicative only.** OpenStreetMap coverage can be
incomplete, and the per-plaza amount is not a verified live NHAI tariff
or a vehicle-class-specific quote. Confirm actual toll locations and
rates before travel.

## API Overview

  -------------------------------------------------------------------------
  Method                  Endpoint                  Purpose
  ----------------------- ------------------------- -----------------------
  GET                     `/api/health/`            Backend health check

  POST                    `/api/routes/generate/`   Generate route
                                                    alternatives,
                                                    checkpoints, weather
                                                    enrichment, risk
                                                    summaries, and
                                                    recommendation
  -------------------------------------------------------------------------

The route-generation request includes trip details such as origin,
destination, departure time, load weight, and checkpoint interval. Refer
to the backend implementation for the exact request schema used by the
current version.

## Project Structure

``` text
RouteWise/
├── backend/
│   ├── manage.py
│   ├── requirements.txt
│   ├── .env                  # local secrets; do not commit
│   ├── <Django project and apps>
│   │   ├── routing/
│   │   └── weather/
│   └── venv/                 # local virtual environment; do not commit
│
├── frontend/
│   ├── package.json
│   ├── .env                  # local frontend keys; do not commit
│   ├── index.html
│   └── src/
│       └── App.jsx
│
├── docs/
└── README.md
```

The exact app and component filenames may vary with the submitted
repository version.

## Limitations and Assumptions

-   **Truck restrictions:** Google Routes is requested in standard
    driving mode. The returned routes are not verified against every
    truck-specific restriction, bridge clearance, axle limit,
    hazardous-material restriction, or local road regulation. Vehicle
    dimensions stored in Truck Profile are informational and are not
    used to certify route legality.
-   **Checkpoint ETA:** Checkpoint arrival times are approximated from
    route distance and total route duration. They are not turn-by-turn,
    segment-specific traffic predictions.
-   **Weather resolution:** Forecasts are model-based and
    geographically/time limited. Forecast availability and accuracy vary
    by location and forecast horizon.
-   **Precipitation interpretation:** Open-Meteo hourly precipitation
    and snowfall values are forecast interval quantities; treating them
    as instantaneous rates is an approximation.
-   **Toll coverage:** Toll discovery depends on community-maintained
    OpenStreetMap data and may miss toll plazas or include incomplete
    records.
-   **Toll prices:** The per-plaza charge is user-configurable and is
    not an official current tariff.
-   **Fuel costs:** Fuel cost depends on the user-entered mileage and
    diesel price, not live fuel-price feeds.
-   **External services:** Google Maps, Google Routes, Geoapify,
    Open-Meteo, and Overpass are third-party services with their own
    quotas, availability, terms, and billing policies.
-   **Local browser data:** Truck profile and application preferences
    are stored in browser `localStorage`; they are not synchronised to a
    user account or backend database.

## Security Notes

-   Never commit `.env` files, API keys, credentials, or local virtual
    environments.
-   Restrict browser API keys by HTTP referrer and enable only the APIs
    required by the frontend.
-   Restrict server-side Google API keys to the required APIs and
    appropriate server usage where possible.
-   Set appropriate usage quotas and budget alerts in Google Cloud.
-   Do not expose server-side API keys in frontend code or public
    repositories.
-   Review third-party API terms and attribution requirements before
    deployment or commercial use.

## Disclaimer

RouteWise is a prototype decision-support tool. It does not replace
official weather warnings, road authority information, vehicle-specific
route validation, or verified toll and fuel pricing. Dispatchers and
drivers must independently confirm road suitability, legal restrictions,
weather conditions, and charges before beginning a journey.
