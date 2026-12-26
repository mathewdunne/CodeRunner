package first;

import first.robot.Robot;
import org.wpilib.framework.RobotBase;

/** Starts the robot program. You should not need to edit this file. */
public final class Main {
  private Main() {}

  public static void main(String... args) {
    RobotBase.startRobot(Robot::new);
  }
}
