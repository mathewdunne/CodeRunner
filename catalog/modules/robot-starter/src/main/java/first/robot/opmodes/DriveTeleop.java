package first.robot.opmodes;

import first.robot.Robot;
import org.wpilib.command3.Scheduler;
import org.wpilib.opmode.PeriodicOpMode;
import org.wpilib.opmode.Teleop;

/** Runs the roller with the controller's left stick. */
@Teleop(name = "Drive Teleop")
public class DriveTeleop extends PeriodicOpMode {
  private final Robot robot;

  public DriveTeleop(Robot robot) {
    this.robot = robot;
  }

  /** Called once when the robot is enabled. */
  @Override
  public void start() {
    Scheduler.getDefault().schedule(robot.roller.runAt(() -> -robot.driver.getLeftY()));
  }
}
