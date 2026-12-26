# Robot Starter

A minimal WPILib 2027 robot that uses commands and
[AdvantageKit](https://docs.advantagekit.org) logging. This is your starting point for
writing robot code that runs in simulation.

## Running it

1. Click **Run** in the CodeRunner Driver Station to build and start the robot.
2. Pick a mode, then pick an **op mode**, such as **Drive Teleop**.
3. Click **Enable**.

Telemetry shows up in AdvantageScope as soon as the robot is running. Commands only run
while the robot is enabled.

## Where the code lives

Your code is in `src/main/java/first/robot/`:

- `Robot.java`: creates your mechanisms and controllers, and runs code every loop in
  `robotPeriodic()`. It also sets up AdvantageKit logging.
- `mechanisms/`: the parts of your robot. `Roller.java` is an example with one command.
- `opmodes/`: what the robot does when it is enabled. Each class here with a `@Teleop` or
  `@Autonomous` line above it shows up in the Driver Station's op mode list.
- `Constants.java`: selects the AdvantageKit runtime mode (sim or replay).

## Checking that it works

The starter logs three values you can open in AdvantageScope:

- `Counter` goes up every loop.
- `RobotPose` drives in a circle around the middle of the field.
- `RollerSpeed` changes when an op mode is running. **Example Auto** holds it at 0.5, and
  **Drive Teleop** follows the left stick.

Edit the code, click **Run**, and watch your changes appear in AdvantageScope.
