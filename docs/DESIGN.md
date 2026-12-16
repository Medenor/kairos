---
name: Kairos
description: Quota tracking and task routing
colors:
  shell: "#292244"
  on-shell: "#faf6ff"
  shell-selected: "#4a3b6d"
  action: "#5c39a4"
  on-action: "#ffffff"
  bg: "#ffffff"
  bg-secondary: "#f6f4fb"
  bg-tertiary: "#efedf7"
  text: "#211c33"
  text-secondary: "#5e566d"
  select-bg: "#eee7fb"
  green: "#1D9E75"
  amber: "#EF9F27"
  red: "#E24B4A"
typography:
  body:
    fontFamily: "system-ui, -apple-system, sans-serif"
    fontSize: "16px"
    lineHeight: 1.5
rounded:
  control: "8px"
  surface: "12px"
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.on-action}"
    rounded: "{rounded.control}"
    height: "44px"
    padding: "8px 16px"
  nav-current:
    backgroundColor: "{colors.shell-selected}"
    textColor: "{colors.on-shell}"
    rounded: "{rounded.control}"
    height: "44px"
---
# Kairos design

## Overview

Kairos opens on the Quotas workspace. The first useful information is the latest reading for each provider, with the update action beside the provider name and the add action before the list.

## Colors

The deep violet header anchors navigation. A lavender workspace separates the shell from neutral provider surfaces.

Provider colours identify providers. Green, amber and red communicate quota state alongside text. Violet identifies navigation selection and actions. Theme tokens and dark counterparts live in `../src/index.css`.

## Typography

System sans typography uses a 32–48px workspace heading, 18px section headings and 14px supporting copy. Reading values use tabular figures and include a unit or direction.

## Layout

On wide screens, a tinted panel beside the quota list contains task selection and the reasoned recommendation. The same panel follows quotas on a phone. An empty workspace leads with the action to add a first provider.

The header wraps into a second row on narrow screens. The provider list precedes routing in reading and keyboard order at every width. Focus indicators follow the active colour scheme.

## Components

Navigation shows the current workspace and moves keyboard focus to its heading. Provider summaries show readings and open inline for updates, reset information and provider actions. Task choices expose their selected state and recommendation changes are announced politely. Clearing all readings lives with sync and data controls in Settings and asks for confirmation.

The Kairos mark is the existing repository asset at `../public/logo_squared.webp`.
