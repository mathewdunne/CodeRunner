package first.robot;

import first.robot.mechanisms.Roller;
import org.littletonrobotics.junction.LogFileUtil;
import org.littletonrobotics.junction.LoggedOpModeRobot;
import org.littletonrobotics.junction.Logger;
import org.littletonrobotics.junction.networktables.NT4Publisher;
import org.littletonrobotics.junction.wpilog.WPILOGReader;
import org.littletonrobotics.junction.wpilog.WPILOGWriter;
import org.wpilib.command3.Scheduler;
import org.wpilib.command3.button.CommandGamepad;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.system.Timer;

/**
 * The robot itself: its mechanisms, its controller, and code that runs every loop. What the robot
 * does once it is enabled lives in the op modes, in the {@code opmodes} package.
 *
 * <p>This starter logs a counter that goes up every loop and a pose that drives in a circle around
 * the middle of the field. Open them in AdvantageScope to check that edit -> run -> telemetry
 * works, then start replacing them with your own code.
 */
public class Robot extends LoggedOpModeRobot {
  // Add your mechanisms and controllers here so every op mode can use them.
  public final Roller roller = new Roller();
  public final CommandGamepad driver = new CommandGamepad(Constants.DRIVER_CONTROLLER_PORT);

  private final Timer timer = new Timer();
  private long counter = 0;

  public Robot() {
    startLogging();
    timer.start();
  }

  /** Called every loop, whether or not the robot is enabled. */
  @Override
  public void robotPeriodic() {
    // Runs your commands. Keep this line.
    Scheduler.getDefault().run();

    // A counter that ticks up once per loop.
    counter++;
    Logger.recordOutput("Counter", counter);

    // A pose that drives in a circle. (0, 0) is the center of the field.
    double seconds = timer.get();
    double radius = 2.0;
    double omega = 1.0;
    double x = radius * Math.cos(omega * seconds);
    double y = radius * Math.sin(omega * seconds);
    Rotation2d heading = new Rotation2d(omega * seconds + Math.PI / 2);
    Logger.recordOutput("RobotPose", new Pose2d(x, y, heading));
  }

  /** Sets up AdvantageKit. You should not need to edit this. */
  private void startLogging() {
    Logger.recordMetadata("ProjectName", BuildConstants.MAVEN_NAME);
    Logger.recordMetadata("BuildDate", BuildConstants.BUILD_DATE);
    Logger.recordMetadata("GitSHA", BuildConstants.GIT_SHA);
    Logger.recordMetadata("GitDate", BuildConstants.GIT_DATE);
    Logger.recordMetadata("GitBranch", BuildConstants.GIT_BRANCH);
    Logger.recordMetadata(
        "GitDirty",
        switch (BuildConstants.DIRTY) {
          case 0 -> "All changes committed";
          case 1 -> "Uncommitted changes";
          default -> "Unknown";
        });

    switch (Constants.currentMode) {
      case REAL:
        // Running on a real robot, log to a USB stick ("/U/logs")
        Logger.addDataReceiver(new WPILOGWriter());
        Logger.addDataReceiver(new NT4Publisher());
        break;

      case SIM:
        // Running a physics simulator, log to NT
        Logger.addDataReceiver(new NT4Publisher());
        break;

      case REPLAY:
        // Replaying a log, set up replay source
        setUseTiming(false); // Run as fast as possible
        String logPath = LogFileUtil.findReplayLog();
        Logger.setReplaySource(new WPILOGReader(logPath));
        Logger.addDataReceiver(new WPILOGWriter(LogFileUtil.addPathSuffix(logPath, "_sim")));
        break;
    }

    Logger.start();
  }
}
