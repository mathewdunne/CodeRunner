---
sidebar_position: 2
title: Using CodeRunner
---

# Using CodeRunner

## Get started

1. Sign in, or if your team is using Classroom mode, ask your mentor for a code.
2. Click **Switch project**, then load a lesson or import a public GitHub project.
3. For a lesson, select **Preview** to read its README and follow the
   instructions. For an imported project, open the files you want to work on.

:::warning[Switching projects discards your current workspace]

Switching or resetting replaces your current files. For an imported project,
commit and push any work you want to keep.

:::

## Robot lessons and imported projects

:::important[Start the simulation from CodeRunner]

Click **Start** in the Driver Station at the bottom of the page for normal
robot simulation. The **▾** beside it also offers **Debug** and **Build** when
you need them. These controls are designed to work with CodeRunner and let you
control your code from the browser. **Do not use** WPILib's *Simulate Robot
Code*, *Debug Robot Code*, or *Build Robot Code* commands in CodeRunner.

:::

![The Driver Station before a run, with Start available and Enable waiting for robot code and communications](../website/static/img/screenshots/using-coderunner-start.png)

1. Click **Start** in the Driver Station.
2. Wait for **Comms** and **Robot Code** to turn green.

![The Driver Station ready to enable, with Comms and Robot Code green](../website/static/img/screenshots/using-coderunner-ready.png)

3. Select **Teleop**, **Auto**, or **Utility**. If the robot code defines op
   modes, also pick one under **Op mode**. A mode's only op mode is picked for
   you, and your last pick is kept when you restart the code. If that op mode is
   gone, the first one in the list is picked. The selector stays visible but
   turned off while the code is stopped.
4. Click **Enable**. If the button is off, hover over it to see why.
5. Click **Stop** when you are finished, or **Restart** to stop the code and re-run with any changes you've made.

Build output and robot output appear in the **Console** tab. Use the top-bar
**AdvantageScope** and **Preview** tabs to switch the tool
beside the editor. AdvantageScope opens by default, and switching tabs does not
reload either of them.

Drag the dividers to resize panes. Use the caret buttons or **User menu → Layout**
to change the layout.

## PathPlanner

The PathPlanner tab is hidden until PathPlanner supports WPILib 2027. Files under
`src/main/deploy/pathplanner/**` stay in your project.

## Preview

Use **Preview** to read project Markdown and HTML reports beside the editor. A
root `README.md` opens automatically; use the searchable picker to find other
documents by name or path, including generated files under `build/reports/**`.

Click **Refresh** after a build or edit to see updated changes.

## Console lessons

`Console` type lessons are pure Java exercises, not robot projects. Because they
do not run a robot simulation, the simulation tools and Driver Station are
hidden and the VS Code editor expands to fill the screen. Use the editor's
**Run** button to run them.

The top bar still offers a **Preview** button for instructions and reports.

## Explore more

While a robot simulation is running, explore the Driver Station's **Auto** and
**Controls** tabs. **Auto** appears when the robot code publishes a chooser
(`Selectable`); **Controls** lets you select a gamepad or keyboard input to control the
simulation.
