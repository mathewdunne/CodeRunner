package first.robot.opmodes;

import first.robot.Robot;
import org.wpilib.command3.Scheduler;
import org.wpilib.opmode.Autonomous;
import org.wpilib.opmode.PeriodicOpMode;

/** Runs the roller at half speed until the robot is disabled. */
@Autonomous(name = "Example Auto")
public class ExampleAuto extends PeriodicOpMode {
  private final Robot robot;

  public ExampleAuto(Robot robot) {
    this.robot = robot;
  }

  /** Called once when the robot is enabled. */
  @Override
  public void start() {
    Scheduler.getDefault().schedule(robot.roller.runAt(() -> 0.5));
  }
}
